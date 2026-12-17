#!/usr/bin/env python3
"""Controls for mas-prepare.py on a small fixture bundle and runtime archive.

The fixture is not an Electron app: this proves the preparation rules and refusals,
not a sandboxed launch. Run directly, or through test_macos_sign.py (the pr-ci step).
"""
import contextlib
import errno
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import plistlib
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("mas_prepare", HERE.parent / "mas-prepare.py")
prepare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare)
SOURCE = "1" * 40
ELECTRON = "39.8.7"
PATCHED = 'x:v8(process.platform,process.mas)?a=N(b8(),y8(r,n,o)):a=N(t,"s")'

# Mock iconutil, sips and xcrun (actool, assetutil) consume the real arguments and log each call. The fixture .icns
# lists the pixel sizes it holds ("icns 256,512,1024"); a fake PNG holds its pixel size ("png 1024").
TOOLS = r'''#!/usr/bin/env python3
import json, os, pathlib, plistlib, sys
tool = pathlib.Path(sys.argv[0]).name
a = sys.argv[1:]
with open(os.environ['MOCK_LOG'], 'a') as f: f.write(json.dumps([tool, *a]) + '\n')
def fail(message):
    print(message, file=sys.stderr); sys.exit(1)
if tool == 'iconutil':
    icns, out = pathlib.Path(a[2]), pathlib.Path(a[a.index('-o') + 1])
    data = icns.read_bytes()
    if a[:2] != ['-c', 'iconset'] or not data.startswith(b'icns '): fail('iconutil: Invalid icns file')
    out.mkdir()
    names = {16: 'icon_16x16', 32: 'icon_32x32', 128: 'icon_128x128', 256: 'icon_256x256', 512: 'icon_512x512',
             1024: 'icon_512x512@2x'}
    for size in map(int, data[5:].decode().split(',')):
        pixels = os.environ.get('MOCK_MASTER_PIXELS', size) if size == 1024 else size
        (out / (names[size] + '.png')).write_text(f'png {pixels}')
elif tool == 'sips' and a[0] == '-g':
    pixels = pathlib.Path(a[-1]).read_text().split()[1]
    print(a[-1] + '\n  pixelWidth: ' + pixels + '\n  pixelHeight: ' + pixels)
elif tool == 'sips' and a[0] == '-z':
    pathlib.Path(a[a.index('--out') + 1]).write_text('png ' + a[1])
elif tool == 'xcrun' and a[0] == 'actool':
    out, partial = pathlib.Path(a[a.index('--compile') + 1]), pathlib.Path(a[a.index('--output-partial-info-plist') + 1])
    catalog, name = pathlib.Path(a[-1]), a[a.index('--app-icon') + 1]
    slots = catalog / (name + '.appiconset')
    # As the real actool (mac2, Xcode 27.3): exit 0 even when it writes no Assets.car.
    if os.environ.get('MOCK_ACTOOL_NO_CAR') == '1': sys.exit(0)
    renditions = [{'AssetType': 'Icon Image', 'Name': name, 'Scale': int(image['scale'][0]),
                   'PixelWidth': int((slots / image['filename']).read_text().split()[1]),
                   'PixelHeight': int((slots / image['filename']).read_text().split()[1]),
                   'RenditionName': image['filename']} for image in json.loads((slots / 'Contents.json').read_text())['images']]
    (out / 'Assets.car').write_text(json.dumps(renditions))
    partial.write_bytes(plistlib.dumps({'CFBundleIconFile': name,
                                        'CFBundleIconName': os.environ.get('MOCK_PARTIAL_NAME', name)}))
elif tool == 'xcrun' and a[:2] == ['assetutil', '--info']:
    if os.environ.get('MOCK_ASSETUTIL_TEXT'):
        print(os.environ['MOCK_ASSETUTIL_TEXT']); sys.exit(0)
    entries = [e for e in json.loads(pathlib.Path(a[2]).read_text())
               if str(e['PixelWidth']) + '@' + str(e['Scale']) != os.environ.get('MOCK_ASSETUTIL_DROP')]
    print(json.dumps([{'Platform': 'macosx'}, *entries, {'AssetType': 'MultiSized Image', 'Name': 'AppIcon'}]))
else:
    fail('unexpected call: ' + tool + ' ' + ' '.join(a))
'''


def snapshot(root):
    """Every path with its type, mode and content, to prove a refusal changed nothing."""
    found = {}
    for path in sorted(root.rglob("*")):
        key = str(path.relative_to(root))
        if path.is_symlink():
            found[key] = "link " + os.readlink(path)
        else:
            found[key] = (path.stat().st_mode, None if path.is_dir() else path.read_bytes())
    return found


class MasPrepareControls(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.app = self.root / "HypeProof Studio.app"
        self.info = {"CFBundleIdentifier": "ai.hypeproof.studio", "CFBundleShortVersionString": "2026.1213.0",
                     "CFBundleVersion": "1.116.08327", "CFBundleHelpBookName": "VS Code HelpBook",
                     "NSCameraUsageDescription": "This app needs access to the camera",
                     # As in the v2026.1216.0 app: an icon name with no asset catalog behind it (90546).
                     "CFBundleIconFile": "HypeProof Studio.icns", "CFBundleIconName": "HypeProof Studio",
                     "LSMinimumSystemVersion": "12.0"}
        self.product = {"commit": SOURCE, "nameShort": "HypeProof Studio", "checksums": {"a": "b"},
                        "extensionsGallery": {"serviceUrl": "https://open-vsx.org"},
                        "tunnelApplicationName": "hypeproof-studio-tunnel", "tunnelApplicationConfig": {}}
        self.put("Contents/Info.plist", plistlib.dumps(self.info))
        self.put("Contents/Resources/app/product.json", json.dumps(self.product).encode())
        self.put("Contents/Resources/app/out/main.js", PATCHED.encode())
        self.framework(self.app / "Contents/Frameworks", b"darwin")
        self.put("Contents/MacOS/HypeProof Studio", b"darwin", 0o755)
        for helper in prepare.HELPERS:
            self.put(f"Contents/Frameworks/HypeProof Studio Helper{helper}.app/Contents/MacOS/HypeProof Studio Helper{helper}", b"darwin", 0o755)
        for name in prepare.DARWIN_ONLY_FRAMEWORKS:
            self.put(f"Contents/Frameworks/{name}/Versions/A/code", b"darwin")
        for name in ("hypeproof-studio", "hypeproof-studio-tunnel"):
            self.put(f"Contents/Resources/app/bin/{name}", b"cli", 0o755)
        for name in (*prepare.REMOVED_EXTENSIONS, "markdown-basics"):
            self.extension(name)
        self.extension("hypeproof-chat")
        self.put("Contents/Resources/app/extensions/hypeproof-chat/dist/extension.js", b'k="hpsDistribution"')
        self.put("Contents/Resources/app/extensions/hypeproof-chat/dist/vendor/node_modules/sdk.mjs", b"sdk")
        self.put("Contents/_CodeSignature/CodeResources", b"old seal")
        # As the release icon (ic08, ic09, ic10): 256, 512 and 1024 px only.
        self.put("Contents/Resources/HypeProof Studio.icns", b"icns 256,512,1024")
        self.bin = self.root / "bin"
        self.bin.mkdir()
        for name in ("iconutil", "sips", "xcrun"):
            (self.bin / name).write_text(TOOLS)
            (self.bin / name).chmod(0o755)
        self.log = self.root / "tools.jsonl"
        environment = patch.dict(os.environ, {"PATH": f"{self.bin}{os.pathsep}{os.environ['PATH']}",
                                              "MOCK_LOG": str(self.log)})
        environment.start()
        self.addCleanup(environment.stop)
        self.archive = self.root / "electron-mas.zip"
        self.write_runtime()
        self.receipt = self.root / "mas-prepare.json"

    def put(self, relative, data, mode=0o644):
        path = self.app / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        path.chmod(mode)

    def extension(self, name, **extra):
        self.put(f"Contents/Resources/app/extensions/{name}/package.json", json.dumps({"name": name, **extra}).encode())

    def framework(self, frameworks, body, version=ELECTRON):
        base = frameworks / "Electron Framework.framework"
        (base / "Versions/A/Resources").mkdir(parents=True)
        (base / "Versions/A/Electron Framework").write_bytes(body)
        (base / "Versions/A/Resources/Info.plist").write_bytes(plistlib.dumps({"CFBundleVersion": version}))
        (base / "Versions/Current").symlink_to("A")
        for name in ("Electron Framework", "Resources"):
            (base / name).symlink_to(f"Versions/Current/{name}")

    def write_runtime(self, version=ELECTRON, extra=()):
        source = self.root / f"runtime-{len(list(self.root.glob('runtime-*')))}"
        frameworks = source / "Electron.app/Contents/Frameworks"
        self.framework(frameworks, b"mas", version)
        executables = [source / "Electron.app/Contents/MacOS/Electron"] + [
            frameworks / f"Electron Helper{h}.app/Contents/MacOS/Electron Helper{h}" for h in prepare.HELPERS]
        for path in executables:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"mas")
            path.chmod(0o755)
        with zipfile.ZipFile(self.archive, "w") as out:
            for path in sorted(source.rglob("*")):
                if path.is_dir() and not path.is_symlink():
                    continue
                entry = zipfile.ZipInfo(str(path.relative_to(source)))
                entry.external_attr = path.lstat().st_mode << 16
                out.writestr(entry, os.readlink(path) if path.is_symlink() else path.read_bytes())
            for name, mode, data in extra:
                entry = zipfile.ZipInfo(name)
                entry.external_attr = mode << 16
                out.writestr(entry, data)
        self.pin = self.root / "pin.json"
        self.pin.write_text(json.dumps({"electron": ELECTRON, "asset": "electron-mas.zip",
                                        "sha256": hashlib.sha256(self.archive.read_bytes()).hexdigest()}))

    def run_prepare(self, **change):
        values = {"app": self.app, "runtime-zip": self.archive, "runtime-pin": self.pin, "source-sha": SOURCE,
                  "build-number": "12.1", "receipt": self.receipt, **{k.replace("_", "-"): v for k, v in change.items()}}
        argv = ["mas-prepare.py"] + [str(part) for key, value in values.items() for part in (f"--{key}", value)]
        errors = io.StringIO()
        with patch.object(sys, "argv", argv), contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(errors):
            return prepare.main(), errors.getvalue()

    def refused(self, reason, **change):
        before = snapshot(self.app)
        code, message = self.run_prepare(**change)
        self.assertEqual(code, 1)
        self.assertIn(reason, message)
        self.assertEqual(snapshot(self.app), before, "a refusal must not change the app")
        self.assertFalse(self.receipt.exists())

    def test_prepares_the_mas_scope(self):
        self.assertEqual(self.run_prepare(), (0, ""))
        frameworks = self.app / "Contents/Frameworks"
        runtime = frameworks / "Electron Framework.framework"
        self.assertEqual((runtime / "Electron Framework").read_bytes(), b"mas")
        self.assertEqual(os.readlink(runtime / "Versions/Current"), "A")
        for path in [self.app / "Contents/MacOS/HypeProof Studio"] + [
                frameworks / f"HypeProof Studio Helper{h}.app/Contents/MacOS/HypeProof Studio Helper{h}" for h in prepare.HELPERS]:
            self.assertEqual(path.read_bytes(), b"mas")
            self.assertTrue(path.stat().st_mode & stat.S_IXUSR)
        for name in prepare.DARWIN_ONLY_FRAMEWORKS:
            self.assertFalse((frameworks / name).exists())
        resources = self.app / "Contents/Resources/app"
        self.assertEqual({p.name for p in (resources / "extensions").iterdir()}, {"hypeproof-chat", "markdown-basics"})
        self.assertFalse((resources / "bin").exists())
        self.assertFalse((resources / "extensions/hypeproof-chat/dist/vendor").exists())
        self.assertFalse((self.app / "Contents/_CodeSignature").exists())
        product = json.loads((resources / "product.json").read_text())
        self.assertEqual(product, {"commit": SOURCE, "nameShort": "HypeProof Studio", "checksums": {"a": "b"},
                                   "hpsDistribution": "mas"})
        info = plistlib.loads((self.app / "Contents/Info.plist").read_bytes())
        self.assertEqual((info["CFBundleShortVersionString"], info["CFBundleVersion"]), ("2026.1213.0", "12.1"))
        self.assertIs(info["ITSAppUsesNonExemptEncryption"], False)
        self.assertNotIn("CFBundleHelpBookName", info)
        self.assertFalse([k for k, v in info.items() if k.endswith("UsageDescription") and "This app needs" in v])
        receipt = json.loads(self.receipt.read_text())
        self.assertEqual((receipt["source_sha"], receipt["build_number"], receipt["signed"]), (SOURCE, "12.1", False))
        # 90546: an AppIcon asset catalog, every slot drawn from the 1024 px image, named in Info.plist.
        car = self.app / "Contents/Resources/Assets.car"
        self.assertEqual((info["CFBundleIconName"], info["CFBundleIconFile"]), ("AppIcon", "HypeProof Studio.icns"))
        catalog = receipt["asset_catalog"]
        self.assertEqual(catalog["sha256"], hashlib.sha256(car.read_bytes()).hexdigest())
        self.assertEqual((catalog["source_icon"], catalog["minimum_deployment_target"], catalog["icon_name_before"]),
                         ("Contents/Resources/HypeProof Studio.icns", "12.0", "HypeProof Studio"))
        self.assertEqual(catalog["renditions"], ["16px@1x", "32px@1x", "32px@2x", "64px@2x", "128px@1x", "256px@1x",
                                                 "256px@2x", "512px@1x", "512px@2x", "1024px@2x"])
        self.assertEqual(sorted((r["PixelWidth"], r["Scale"]) for r in json.loads(car.read_text())),
                         sorted((size * scale, scale) for size, scale in prepare.ICON_SLOTS))
        calls = [json.loads(line) for line in self.log.read_text().splitlines()]
        self.assertEqual([c[0] if c[0] != "xcrun" else c[1] for c in calls if c[0] != "sips" or c[1] == "-g"],
                         ["iconutil", "sips", "actool", "assetutil"])
        self.assertEqual(len([c for c in calls if c[:2] == ["sips", "-z"]]), 10)
        for call in calls:
            if call[:2] == ["sips", "-z"]:
                self.assertTrue(call[4].endswith("icon_512x512@2x.png"), call)

    # studio-mas-build 49998390680: Apple validation passed and App Store Connect processing refused the build (90546).
    # Every way the catalog can come out wrong is refused here, before the first change to the app.
    def test_refuses_an_app_icon_it_cannot_compile_into_a_catalog(self):
        icns = "Contents/Resources/HypeProof Studio.icns"
        cases = ((None, None, "no 1024 px image (icon_512x512@2x): HypeProof Studio.icns", b"icns 256,512"),
                 ("MOCK_MASTER_PIXELS", "1000", "largest image is 1000x1000, not 1024x1024", None),
                 ("MOCK_ACTOOL_NO_CAR", "1", "actool wrote no Assets.car", None),
                 ("MOCK_PARTIAL_NAME", "Other", "did not name the app icon AppIcon (CFBundleIconName 'Other')", None),
                 ("MOCK_ASSETUTIL_DROP", "1024@2", "Assets.car lacks AppIcon renditions (pixels, scale) [(1024, 2)]",
                  None),
                 ("MOCK_ASSETUTIL_DROP", "16@1", "[(16, 1)]", None),
                 ("MOCK_ASSETUTIL_TEXT", "not json", "assetutil --info printed no JSON", None),
                 ("MOCK_ASSETUTIL_TEXT", "{}", "unexpected document", None),
                 (None, None, "iconutil -c failed (1): iconutil: Invalid icns file", b"not an icon"))
        for variable, value, reason, data in cases:
            with self.subTest(reason=reason):
                if data is not None:
                    self.put(icns, data)
                with patch.dict(os.environ, {variable: value} if variable else {}):
                    self.refused(reason)
                self.put(icns, b"icns 256,512,1024")
        info = dict(self.info)
        for change, reason in ((lambda i: i.pop("CFBundleIconFile"), "names no app icon file"),
                               (lambda i: i.update(CFBundleIconFile="../outside.icns"), "names no app icon file"),
                               (lambda i: i.update(CFBundleIconFile="Missing"), "missing or a symlink: "
                                                                                "Contents/Resources/Missing.icns"),
                               (lambda i: i.pop("LSMinimumSystemVersion"), "no usable LSMinimumSystemVersion: None")):
            with self.subTest(reason=reason):
                changed = dict(info)
                change(changed)
                self.put("Contents/Info.plist", plistlib.dumps(changed))
                self.refused(reason)
        self.put("Contents/Info.plist", plistlib.dumps(info))
        (self.app / "Contents/Resources/Icon.icns").symlink_to("HypeProof Studio.icns")
        self.put("Contents/Info.plist", plistlib.dumps({**info, "CFBundleIconFile": "Icon.icns"}))
        self.refused("missing or a symlink: Contents/Resources/Icon.icns")

    def test_refuses_an_app_it_cannot_vouch_for(self):
        self.refused("source stamp mismatch", source_sha="2" * 40)
        self.refused("build number", build_number="0.1")
        self.refused("build number", build_number="1.2.3.4")
        for version in ("2026.1213.0-rc.1", "1.2.3.4"):
            self.put("Contents/Info.plist", plistlib.dumps({**self.info, "CFBundleShortVersionString": version}))
            self.refused("three integers")
        self.put("Contents/Info.plist", plistlib.dumps(self.info))
        self.put("Contents/Resources/app/out/main.js", b"a=N(t,`${n}-${o}.sock`)")
        self.refused("#4704")
        self.put("Contents/Resources/app/out/main.js", PATCHED.encode())
        self.put("Contents/Resources/app/extensions/hypeproof-chat/dist/extension.js", b"older extension")
        self.refused("#4712")

    def test_refuses_the_wrong_runtime(self):
        self.archive.write_bytes(self.archive.read_bytes() + b"tampered")
        self.refused("does not match the pinned")
        self.write_runtime(version="40.0.0")
        self.refused("different Electron version")
        for name, mode, data in [("../outside", 0o100644, b"x"), ("Electron.app/link", 0o120777, b"../../outside")]:
            self.write_runtime(extra=[(name, mode, data)])
            self.refused("escapes")
        self.write_runtime()
        plist = self.app / "Contents/Frameworks/Electron Framework.framework/Versions/A/Resources/Info.plist"
        plist.write_bytes(plistlib.dumps({"CFBundleVersion": "40.0.0"}))
        self.refused("not built on Electron")

    def test_refuses_a_kept_extension_that_needs_a_removed_one(self):
        self.extension("new-feature", extensionDependencies=["vscode.git"])
        self.refused("new-feature depends on removed vscode.git")

    # Apple 90255, studio-mas-build 49939115536: the bundled extension's package.json was 0600, and the package
    # installs as root. 49960051602: widened to 0604 (others only), the root:wheel install left the group without read,
    # and Apple refused it again. Every class gets read: a+r on files, a+rx on directories.
    def test_widens_only_read_bits_and_lists_every_change(self):
        manifest = self.app / "Contents/Resources/app/extensions/hypeproof-chat/package.json"
        owner_only = self.app / "Contents/Resources/app/out"
        read_only = self.app / "Contents/Resources/app/extensions/markdown-basics/package.json"
        special = self.app / "Contents/Resources/app/out/tool"
        others_only = self.app / "Contents/Resources/app/out/others-only.json"
        self.put("Contents/Resources/app/out/others-only.json", b"{}", 0o604)
        no_group_search = self.app / "Contents/Resources/app/extensions/markdown-basics"
        self.put("Contents/Resources/app/out/tool", b"tool", 0o2750)
        manifest.chmod(0o600)
        read_only.chmod(0o400)
        owner_only.chmod(0o700)
        no_group_search.chmod(0o745)
        paths = (manifest, owner_only, read_only, special, others_only, no_group_search)
        before = {p: stat.S_IMODE(p.lstat().st_mode) for p in paths}
        self.assertEqual(self.run_prepare(), (0, ""))
        expected = {manifest: 0o644, owner_only: 0o755, read_only: 0o444, special: before[special] | 0o444,
                    others_only: 0o644, no_group_search: 0o755}
        for path, mode in expected.items():
            self.assertEqual(stat.S_IMODE(path.lstat().st_mode), mode, path)
        # setuid, setgid and sticky bits stay as they were; no write bit is ever added.
        self.assertEqual(stat.S_IMODE(special.lstat().st_mode) & 0o7000, before[special] & 0o7000)
        widened = json.loads(self.receipt.read_text())["permissions_widened"]
        listed = {w["path"]: (w["from"], w["to"]) for w in widened}
        self.assertEqual(len(listed), len(widened))
        for path, mode in expected.items():
            self.assertEqual(listed.get(str(path.relative_to(self.app))), (oct(before[path]), oct(mode)), path)
        for entry in widened:
            self.assertEqual(int(entry["to"], 8) & ~int(entry["from"], 8) & ~0o555, 0, entry)
        for path in [self.app, *self.app.rglob("*")]:
            if path.is_symlink():
                continue
            needed = 0o555 if path.is_dir() else 0o444
            self.assertEqual(path.lstat().st_mode & needed, needed, path)

    def test_refuses_a_symlink_that_leaves_the_app_before_changing_anything(self):
        link = self.app / "Contents/Resources/app/extensions/hypeproof-chat/escape"
        for target in ("/etc", "../../../../../../outside", str(self.root)):
            with self.subTest(target=target):
                link.symlink_to(target)
                try:
                    self.refused("symlink leaves the app: Contents/Resources/app/extensions/hypeproof-chat/escape")
                finally:
                    link.unlink()
        # A link that stays inside is kept, as the framework's own links are.
        link.symlink_to("package.json")
        self.assertEqual(self.run_prepare(), (0, ""))
        self.assertEqual(os.readlink(link), "package.json")

    # G1 g189: containment comes before anything in the app is read or written, and a walk error is a refusal.
    def test_refuses_a_link_before_reading_through_it(self):
        outside = self.root / "outside.json"
        outside.write_text("not json")
        product = self.app / "Contents/Resources/app/product.json"
        product.unlink()
        product.symlink_to(outside)
        self.refused("symlink leaves the app: Contents/Resources/app/product.json")
        self.assertEqual(outside.read_text(), "not json")

    def test_refuses_a_link_at_a_path_it_writes(self):
        info = self.app / "Contents/Info.plist"
        (self.app / "Contents/Resources/Info.plist").write_bytes(info.read_bytes())
        info.unlink()
        info.symlink_to("Resources/Info.plist")
        self.refused("a path this run writes is, or is under, a symlink: Contents/Info.plist")

    def test_refuses_a_directory_it_cannot_list(self):
        # Others may list it (0105), so a check that skips what it cannot read would pass it and miss the 0600 child.
        locked = self.app / "Contents/Resources/app/extensions/hypeproof-chat/locked"
        self.put("Contents/Resources/app/extensions/hypeproof-chat/locked/secret.json", b"{}", 0o600)
        locked.chmod(0o105)
        self.addCleanup(locked.chmod, 0o755)
        self.refused(f"cannot list {locked}")

    def test_fails_on_a_file_it_could_not_widen(self):
        manifest = self.app / "Contents/Resources/app/extensions/hypeproof-chat/package.json"
        manifest.chmod(0o600)
        real = prepare.set_mode

        def dropped(path, mode):
            # A file system that accepts the call and keeps the old mode.
            if path != manifest:
                real(path, mode)

        with patch.object(prepare, "set_mode", dropped):
            code, message = self.run_prepare()
        self.assertEqual(code, 1)
        self.assertIn("not readable by every user, so root-only once installed (Apple 90255): "
                      "Contents/Resources/app/extensions/hypeproof-chat/package.json (0o600)", message)
        self.assertFalse(self.receipt.exists())

    def test_fails_when_a_file_refuses_the_mode_change(self):
        manifest = self.app / "Contents/Resources/app/extensions/hypeproof-chat/package.json"
        manifest.chmod(0o600)
        real = prepare.set_mode

        def refused(path, mode):
            if path == manifest:
                raise PermissionError(errno.EPERM, "Operation not permitted", str(path))
            real(path, mode)

        with patch.object(prepare, "set_mode", refused):
            code, message = self.run_prepare()
        self.assertEqual(code, 1)
        self.assertIn("cannot widen Contents/Resources/app/extensions/hypeproof-chat/package.json to 0o644", message)
        self.assertFalse(self.receipt.exists())

    def test_matches_the_signer_preflight(self):
        signer_spec = importlib.util.spec_from_file_location("macos_sign_mas", HERE.parent / "macos-sign-mas.py")
        signer = importlib.util.module_from_spec(signer_spec)
        signer_spec.loader.exec_module(signer)
        wanted = type("Args", (), {"source_sha": SOURCE})
        with self.assertRaises(signer.SigningError):
            signer.check_bundle(self.app, wanted)
        # As in the v2026.1216.0 app: the signer refuses this file until mas-prepare widens it (Apple 90255).
        (self.app / "Contents/Resources/app/extensions/hypeproof-chat/package.json").chmod(0o600)
        self.assertEqual(self.run_prepare(), (0, ""))
        signer.check_bundle(self.app, wanted)


class RealAssetCatalog(unittest.TestCase):
    """The asset catalog path with the real iconutil, sips, actool and assetutil (macOS with Xcode).

    The mocks above cannot show what actool writes or what assetutil reads back; on mac2 (Xcode 27.3) actool exited 0
    for an incomplete icon set and wrote a catalog without the missing slot. HPS_REQUIRE_REAL_ACTOOL=1 makes a host
    without these tools an error instead of a skip. The prepare job runs this path on every MAS build through
    mas-prepare.py itself. NOT evidence that App Store Connect accepts the catalog.
    """
    ICON = Path("/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericApplicationIcon.icns")

    @classmethod
    def setUpClass(cls):
        def found(name):
            return subprocess.run(["xcrun", "--find", name], capture_output=True).returncode == 0
        darwin = sys.platform == "darwin"
        missing = [name for name, ok in (("macOS", darwin), ("iconutil", shutil.which("iconutil")),
                                         ("sips", shutil.which("sips")), ("actool", darwin and found("actool")),
                                         ("assetutil", darwin and found("assetutil")),
                                         (str(cls.ICON), cls.ICON.is_file())) if not ok]
        if missing:
            if os.environ.get("HPS_REQUIRE_REAL_ACTOOL") == "1":
                raise AssertionError(f"the real asset catalog check is required here, but this host lacks {missing}")
            raise unittest.SkipTest(f"needs {missing}")

    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="hps-mas-catalog-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()

    def scratch(self, name):
        path = self.root / name
        path.mkdir()
        return path

    def test_a_1024_icon_compiles_to_every_slot_and_reads_back(self):
        car, renditions = prepare.build_asset_catalog(self.ICON, self.scratch("full"), "12.0")
        self.assertEqual(renditions, [f"{size * scale}px@{scale}x" for size, scale in
                                      sorted(prepare.ICON_SLOTS, key=lambda slot: (slot[0] * slot[1], slot[1]))])
        self.assertGreater(len(car), 1000)

    def test_an_icon_without_a_1024_image_is_refused(self):
        source = self.scratch("source") / "small.iconset"
        subprocess.run(["iconutil", "-c", "iconset", self.ICON, "-o", source], check=True, capture_output=True)
        for path in source.iterdir():
            if path.name not in ("icon_16x16.png", "icon_16x16@2x.png"):
                path.unlink()
        small = self.root / "small.icns"
        subprocess.run(["iconutil", "-c", "icns", source, "-o", small], check=True, capture_output=True)
        with self.assertRaisesRegex(prepare.PrepareError, r"no 1024 px image \(icon_512x512@2x\): small\.icns"):
            prepare.build_asset_catalog(small, self.scratch("small"), "12.0")

    def test_assetutil_refuses_a_catalog_actool_compiled_without_the_1024_slot(self):
        scratch = self.scratch("no1024")
        source = scratch / "source.iconset"
        subprocess.run(["iconutil", "-c", "iconset", self.ICON, "-o", source], check=True, capture_output=True)
        slots = scratch / "Assets.xcassets" / f"{prepare.APP_ICON}.appiconset"
        slots.mkdir(parents=True)
        (scratch / "Assets.xcassets/Contents.json").write_text(json.dumps(prepare.CATALOG_INFO))
        images = []
        for size, scale in prepare.ICON_SLOTS:
            if (size, scale) == (512, 2):
                continue
            name = f"icon_{size}x{size}{'@2x' if scale == 2 else ''}.png"
            subprocess.run(["sips", "-z", str(size * scale), str(size * scale), source / "icon_512x512@2x.png",
                            "--out", slots / name], check=True, capture_output=True)
            images.append({"idiom": "mac", "size": f"{size}x{size}", "scale": f"{scale}x", "filename": name})
        (slots / "Contents.json").write_text(json.dumps({"images": images, **prepare.CATALOG_INFO}))
        compiled = scratch / "compiled"
        compiled.mkdir()
        result = subprocess.run(["xcrun", "actool", "--compile", compiled, "--platform", "macosx",
                                 "--minimum-deployment-target", "12.0", "--app-icon", prepare.APP_ICON,
                                 "--output-partial-info-plist", scratch / "partial.plist",
                                 scratch / "Assets.xcassets"], capture_output=True, text=True)
        # actool lets it through: exit 0 and an Assets.car without the 1024 px rendition.
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((compiled / "Assets.car").is_file())
        with self.assertRaisesRegex(prepare.PrepareError, r"lacks AppIcon renditions \(pixels, scale\) \[\(1024, 2\)\]"):
            prepare.check_asset_catalog(compiled / "Assets.car")


if __name__ == "__main__":
    unittest.main()
