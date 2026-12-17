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
import stat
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
                     "NSCameraUsageDescription": "This app needs access to the camera"}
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


if __name__ == "__main__":
    unittest.main()
