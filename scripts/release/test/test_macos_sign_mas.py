#!/usr/bin/env python3
"""Process-level controls for the Mac App Store signer with mocked Apple tools.

NOT evidence of an Apple-signed build, App Review acceptance or a sandboxed launch.
Run directly, or through test_macos_sign.py (the pr-ci step runs that file).
"""
import argparse
import contextlib
from datetime import datetime, timedelta
import importlib.util
import io
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import stat
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("macos_sign_mas", HERE.parent / "macos-sign-mas.py")
mas = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mas)
direct_spec = importlib.util.spec_from_file_location("macos_sign_direct", HERE.parent / "macos-sign.py")
direct = importlib.util.module_from_spec(direct_spec)
direct_spec.loader.exec_module(direct)
TEAM = "A1B2C3D4E5"
APP_CERT = "A" * 40
PKG_CERT = "B" * 40
SOURCE = "1" * 40

# Mock executables consume the real CLI arguments and log every invocation.
TOOLS = r'''#!/usr/bin/env python3
import json, os, pathlib, plistlib, sys
tool = pathlib.Path(sys.argv[0]).name
a = sys.argv[1:]
with open(os.environ['MOCK_LOG'], 'a') as f: f.write(json.dumps([tool, *a]) + '\n')
def fail(message):
    print(message, file=sys.stderr); sys.exit(1)
team = os.environ.get('MOCK_TEAM', 'A1B2C3D4E5')
state = pathlib.Path(os.environ['MOCK_STATE'])
signed = json.loads(state.read_text()) if state.exists() else {}
if tool == 'security':
    if a[0] == 'list-keychains':
        search = pathlib.Path(os.environ['MOCK_SEARCH_LIST'])
        if '-s' in a: search.write_text(json.dumps(a[a.index('-s')+1:]))
        else:
            for item in json.loads(search.read_text()): print(json.dumps(item))
    elif a[0] == 'cms':
        sys.stdout.write(pathlib.Path(a[a.index('-i')+1]).read_text())
    elif a[0] == 'find-identity':
        app_kind = os.environ.get('MOCK_APP_KIND', 'Apple Distribution')
        print('  1) ' + 'A'*40 + ' "' + app_kind + ': Fixture (' + team + ')"')
        if '-p' not in a:
            pkg_kind = os.environ.get('MOCK_PKG_KIND', '3rd Party Mac Developer Installer')
            print('  2) ' + 'B'*40 + ' "' + pkg_kind + ': Fixture (' + team + ')"')
elif tool == 'file':
    p = a[-1]
    print('Mach-O 64-bit executable arm64' if '/MacOS/' in p or p.endswith('runtime')
          else 'Mach-O 64-bit dynamically linked shared library arm64')
elif tool == 'codesign':
    p = a[-1]
    if '--sign' in a:
        main_info = pathlib.Path(os.environ['MOCK_MAIN_APP']) / 'Contents/Info.plist'
        if plistlib.loads(main_info.read_bytes()).get('LSApplicationCategoryType') != 'public.app-category.education':
            fail('Education category must be stamped before the first signature')
        search = json.loads(pathlib.Path(os.environ['MOCK_SEARCH_LIST']).read_text())
        if a[a.index('--keychain')+1] not in search: fail('The specified item could not be found in the keychain.')
        policy = None
        if '--entitlements' in a:
            policy = plistlib.loads(pathlib.Path(a[a.index('--entitlements')+1]).read_bytes())
            drop = os.environ.get('MOCK_DROP_SANDBOX')
            if drop and drop in p: policy.pop('com.apple.security.app-sandbox', None)
        # "<path part>|<key>": the signature drops or gains that entitlement (a signer or tool defect).
        # MOCK_INT_KEY: that entitlement reads back as the integer 1 instead of <true/>.
        for variable, change in (('MOCK_DROP_KEY', 'drop'), ('MOCK_ADD_KEY', 'add'), ('MOCK_INT_KEY', 'int')):
            where, _, key = os.environ.get(variable, '').partition('|')
            if where and where in p:
                policy = dict(policy or {})
                if change == 'drop': policy.pop(key, None)
                else: policy[key] = 1 if change == 'int' else True
        signed[p] = policy
        # As the real codesign: a bundle's signature is stored in its main executable (CFBundleExecutable, or the
        # bundle's name without that key), replacing what that file was signed with (run 49929560182).
        bundle = pathlib.Path(p)
        # MOCK_SEAL_MODE: the app's seal is written with that mode (codesign creating an unreadable file); "umask"
        # leaves it to the process umask, as the real codesign does (mac2, macOS 27.2.1).
        if os.environ.get('MOCK_SEAL_MODE') and p == os.environ['MOCK_MAIN_APP']:
            seal = bundle / 'Contents/_CodeSignature/CodeResources'
            seal.parent.mkdir(exist_ok=True)
            seal.write_bytes(b'seal')
            if os.environ['MOCK_SEAL_MODE'] != 'umask':
                seal.chmod(int(os.environ['MOCK_SEAL_MODE'], 8))
        if bundle.suffix in ('.app', '.xpc', '.appex') and bundle.is_dir():
            info = plistlib.loads((bundle / 'Contents/Info.plist').read_bytes())
            signed[str(bundle / 'Contents/MacOS' / info.get('CFBundleExecutable', bundle.stem))] = policy
        state.write_text(json.dumps(signed))
    elif '--display' in a and '--entitlements' in a:
        # As the real codesign: the XML on stdout, "Executable=<path>" on stderr. run() joins stdout + stderr, so the
        # signer sees the XML followed by that line (run 49850054332 attempt 3).
        if signed.get(p) is not None: sys.stdout.write(plistlib.dumps(signed[p]).decode())
        # "<path part>|plist" or "<path part>|junk": more on stdout after the plist.
        where, _, trailer = os.environ.get('MOCK_ENT_TRAILER', '').partition('|')
        if where and where in p:
            sys.stdout.write(plistlib.dumps({'com.apple.security.app-sandbox': True}).decode() if trailer == 'plist' else 'junk\n')
        print('Executable=' + p, file=sys.stderr)
    elif '--display' in a:
        if p not in signed: fail('code object is not signed at all')
        print('Authority=' + os.environ.get('MOCK_SIGNED_KIND', 'Apple Distribution') + ': Fixture (' + team + ')')
        print('TeamIdentifier=' + team)
elif tool == 'productbuild':
    pathlib.Path(a[-1]).write_bytes(b'xar fixture package')
elif tool == 'pkgutil' and a[0] == '--expand':
    # As the real tool: the Distribution naming each component as "#<file>", and a directory per component holding
    # its Bom. MOCK_NO_BOM: the component has no Bom. MOCK_EXTRA_COMPONENT: a second listed component without one.
    expanded = pathlib.Path(a[2])
    names = ['ai.hypeproof.studio.pkg'] + (['second.pkg'] if os.environ.get('MOCK_EXTRA_COMPONENT') == '1' else [])
    for name in names:
        (expanded / name).mkdir(parents=True)
    if os.environ.get('MOCK_NO_BOM') != '1':
        (expanded / names[0] / 'Bom').write_bytes(b'bom fixture')
    (expanded / 'Distribution').write_text('<?xml version="1.0" encoding="utf-8"?><installer-gui-script>'
        + ''.join('<pkg-ref id="' + n + '"/><pkg-ref id="' + n + '" version="1">#' + n + '</pkg-ref>' for n in names)
        + '</installer-gui-script>')
elif tool == 'pkgutil':
    print('Status: signed by a certificate trusted by macOS\n    1. '
          + os.environ.get('MOCK_PKG_KIND', '3rd Party Mac Developer Installer') + ': Fixture (' + team + ')')
elif tool == 'lsbom':
    if a[:2] != ['-p', 'mugf']: fail('lsbom: the signer must ask for mode, uid, gid and path')
    # As the real lsbom on a productbuild package (run 49960051602): "." at mode 0, then every path of the app with its
    # mode, links not followed, uid and gid 0. MOCK_BOM_ROOT_ONLY: "." alone. MOCK_BOM_EXTRA: "<octal mode>:<path>"
    # entries, "|"-separated, that change or add a row; MOCK_BOM_DROP: paths left out; MOCK_BOM_RAW: one line as it is.
    app = pathlib.Path(os.environ['MOCK_MAIN_APP'])
    rows = {'.': '0'}
    if os.environ.get('MOCK_BOM_ROOT_ONLY') != '1':
        for folder, dirs, files in os.walk(app):
            for path in [pathlib.Path(folder)] + [pathlib.Path(folder) / n for n in dirs + files]:
                rows.setdefault('./' + str(path.relative_to(app.parent)), format(path.lstat().st_mode, 'o'))
    for entry in filter(None, os.environ.get('MOCK_BOM_EXTRA', '').split('|')):
        mode, _, path = entry.partition(':')
        rows[path] = mode
    for path in filter(None, os.environ.get('MOCK_BOM_DROP', '').split('|')):
        del rows[path]
    lines = [mode + '\t0\t0\t' + path for path, mode in rows.items()]
    if os.environ.get('MOCK_BOM_RAW'): lines.append(os.environ['MOCK_BOM_RAW'])
    print('\n'.join(lines))
'''


class MasSigningControls(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.bin = self.root / "bin"
        self.bin.mkdir()
        for name in ["security", "file", "codesign", "productbuild", "pkgutil", "lsbom"]:
            tool = self.bin / name
            tool.write_text(TOOLS)
            tool.chmod(0o755)
        self.log = self.root / "invocations.jsonl"
        self.keychain = self.root / "mas.keychain-db"
        self.keychain.touch()
        self.search = self.root / "search-list.json"
        self.original_search = ["/fixture/login.keychain-db"]
        self.search.write_text(json.dumps(self.original_search))
        self.app = self.root / "HypeProof Studio.app"
        (self.app / "Contents/Resources/app/bin").mkdir(parents=True, exist_ok=True)
        (self.app / "Contents/Info.plist").write_bytes(plistlib.dumps({
            "CFBundleExecutable": "HypeProof Studio", "CFBundleIdentifier": "ai.hypeproof.studio",
            "CFBundleShortVersionString": "2026.1211.0"}))
        self.product = {"commit": SOURCE, "nameShort": "HypeProof Studio", "hpsDistribution": "mas"}
        self.write_product()
        self.native("Contents/MacOS/HypeProof Studio")
        self.native("Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework")
        (self.app / "Contents/Frameworks/Electron Framework.framework/Versions/Current").symlink_to("A")
        self.native("Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libffmpeg.dylib")
        for helper in ["", " (GPU)", " (Plugin)", " (Renderer)"]:
            self.native(f"Contents/Frameworks/HypeProof Studio Helper{helper}.app/Contents/MacOS/HypeProof Studio Helper{helper}")
            # As in the real package (run 49929560182): the helpers have no CFBundleExecutable.
            (self.app / f"Contents/Frameworks/HypeProof Studio Helper{helper}.app/Contents/Info.plist").write_bytes(
                plistlib.dumps({"CFBundleIdentifier": "ai.hypeproof.studio.helper",
                                "CFBundleName": f"HypeProof Studio Helper{helper}", "CFBundlePackageType": "APPL"}))
        self.native("Contents/Resources/app/extensions/chat/dist/vendor/runtime")
        self.native("Contents/Resources/app/extensions/chat/dist/vendor/addon.node")
        self.profile = self.root / "fixture.provisionprofile"
        self.write_profile()
        self.args = argparse.Namespace(
            identity=APP_CERT, installer_identity=PKG_CERT, team_id=TEAM, keychain=str(self.keychain),
            profile=str(self.profile), development=False, app=str(self.app), source_sha=SOURCE,
            output=str(self.root / "dist"), evidence=str(self.root / "evidence"))
        environment = {k: v for k, v in os.environ.items() if not k.startswith(("MOCK_", "GITHUB_"))}
        environment.update(PATH=str(self.bin) + os.pathsep + os.environ["PATH"], MOCK_LOG=str(self.log),
                           MOCK_SEARCH_LIST=str(self.search), MOCK_STATE=str(self.root / "signed.json"),
                           MOCK_MAIN_APP=str(self.app))
        self.env = patch.dict(os.environ, environment, clear=True)
        self.env.start(); self.addCleanup(self.env.stop)
        self.platform = patch.object(mas.sys, "platform", "darwin")
        self.platform.start(); self.addCleanup(self.platform.stop)

    def native(self, relative, magic=b"\xcf\xfa\xed\xfe"):
        p = self.app / relative
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(magic + b"fixture")
        p.chmod(0o755)

    def write_product(self):
        (self.app / "Contents/Resources/app/product.json").write_text(json.dumps(self.product))

    def write_profile(self, **changes):
        profile = {"UUID": "11111111-2222-3333-4444-555555555555", "Name": "HP Studio Mac App Store",
                   "TeamIdentifier": [TEAM], "ExpirationDate": datetime.now() + timedelta(days=300),
                   "Entitlements": {"com.apple.application-identifier": f"{TEAM}.ai.hypeproof.studio"}}
        profile.update(changes)
        self.profile.write_bytes(plistlib.dumps({k: v for k, v in profile.items() if v is not None}))

    def release(self):
        with contextlib.redirect_stdout(io.StringIO()):
            mas.release(self.args)

    def calls(self):
        return [json.loads(line) for line in self.log.read_text().splitlines()] if self.log.exists() else []

    def sign_calls(self):
        return [c for c in self.calls() if c[0] == "codesign" and "--sign" in c]

    def receipt(self):
        return Path(self.args.output) / mas.RECEIPT

    def assertRefusedBeforeSigning(self, pattern):
        with self.assertRaisesRegex(mas.SigningError, pattern):
            self.release()
        self.assertEqual(self.sign_calls(), [])
        self.assertFalse(self.receipt().exists())
        self.assertFalse((Path(self.args.output) / mas.PACKAGE).exists())

    def test_app_store_release_signs_inside_out_with_sandbox_and_packages(self):
        self.release()
        commands = self.sign_calls()
        paths = [Path(c[-1]) for c in commands]
        self.assertEqual(paths[-1], self.app)
        for child in paths:
            for parent in paths:
                if parent != child and parent in child.parents:
                    self.assertLess(paths.index(child), paths.index(parent))
        # A bundle's main executable is signed only by its bundle (run 49929560182); every other object is signed.
        main_executables = {self.app / "Contents/MacOS/HypeProof Studio"} | {
            self.app / f"Contents/Frameworks/HypeProof Studio Helper{h}.app/Contents/MacOS/HypeProof Studio Helper{h}"
            for h in ["", " (GPU)", " (Plugin)", " (Renderer)"]}
        self.assertEqual(set(paths), set(mas.code_objects(self.app)) - main_executables)
        self.assertEqual(len(paths), len(set(paths)))
        by_path = {Path(c[-1]): c for c in commands}
        for path, command in by_path.items():
            self.assertNotIn("--deep", command)
            self.assertEqual(command[command.index("--sign") + 1], APP_CERT)
            policy = command[command.index("--entitlements") + 1] if "--entitlements" in command else None
            if path == self.app:
                granted = plistlib.loads(Path(policy).read_bytes())
                self.assertIs(granted[mas.SANDBOX], True)
                self.assertEqual(granted["com.apple.application-identifier"], f"{TEAM}.ai.hypeproof.studio")
                self.assertEqual(granted["com.apple.security.application-groups"], [f"{TEAM}.ai.hypeproof.studio"])
            elif path.suffix == ".app" or "/MacOS/" in str(path) or path.name == "runtime":
                self.assertEqual(Path(policy), mas.ENTITLEMENTS / "inherit.plist")
            else:
                self.assertIsNone(policy, path)
        info = plistlib.loads((self.app / "Contents/Info.plist").read_bytes())
        self.assertEqual(info["ElectronTeamID"], TEAM)
        self.assertEqual((self.app / "Contents/embedded.provisionprofile").read_bytes(), self.profile.read_bytes())
        build = [c for c in self.calls() if c[0] == "productbuild"]
        self.assertEqual(len(build), 1)
        self.assertEqual(build[0][build[0].index("--sign") + 1], PKG_CERT)
        self.assertEqual(build[0][build[0].index("--component") + 1], str(self.app))
        # The package's own modes are read back after its signature: the Bom the installer applies (Apple 90255).
        tools = [c[:2] for c in self.calls() if c[0] in {"productbuild", "pkgutil", "lsbom"}]
        self.assertEqual(tools, [["productbuild", "--component"], ["pkgutil", "--check-signature"],
                                 ["pkgutil", "--expand"], ["lsbom", "-p"]])
        expand = next(c for c in self.calls() if c[:2] == ["pkgutil", "--expand"])
        self.assertEqual(expand[2], str(Path(self.args.output) / mas.PACKAGE))
        self.assertFalse(Path(expand[3]).exists(), "the expanded package must not outlive the check")
        receipt = json.loads(self.receipt().read_text())
        # "." plus the app and every path below it.
        walked = 1 + sum(len(dirs) + len(files) for _, dirs, files in os.walk(self.app))
        self.assertEqual(receipt["verification"]["package_entries_readable"], 1 + walked)
        self.assertEqual(receipt["schema"], "hps-macos-mas-signing/v1")
        self.assertEqual(receipt["mode"], "app-store")
        self.assertEqual(receipt["signing"]["type"], "Apple Distribution")
        self.assertEqual(receipt["artifact"]["sha256"], mas.sha256(Path(self.args.output) / mas.PACKAGE))
        self.assertFalse(receipt["release_eligible"])
        self.assertEqual(receipt["signed_by_their_bundle"],
                         sorted(str(p.relative_to(self.app)) for p in main_executables))
        self.assertEqual(json.loads(self.search.read_text()), self.original_search)
        original = self.receipt().read_bytes()
        self.args.evidence = str(self.root / "evidence-2")
        with self.assertRaisesRegex(mas.SigningError, "already exists"):
            self.release()
        self.assertEqual(self.receipt().read_bytes(), original)

    def test_developer_id_and_other_wrong_identities_fail_before_signing(self):
        for kind in ["Developer ID Application", "Apple Development", "Self Signed",
                     "3rd Party Mac Developer Application"]:
            with self.subTest(kind=kind):
                os.environ["MOCK_APP_KIND"] = kind
                self.args.evidence = str(self.root / f"evidence-{kind}")
                self.assertRefusedBeforeSigning("not a Mac App Store release signing identity")
        os.environ.pop("MOCK_APP_KIND")
        for identity, pattern in [("-", "SHA-1 required"), (None, "SHA-1 required")]:
            with self.subTest(identity=identity):
                self.args.identity = identity
                self.assertRefusedBeforeSigning(pattern)

    def test_developer_id_installer_and_wrong_team_fail_before_signing(self):
        os.environ["MOCK_PKG_KIND"] = "Developer ID Installer"
        self.assertRefusedBeforeSigning("not a Mac App Store installer identity")
        os.environ.pop("MOCK_PKG_KIND")
        os.environ["MOCK_TEAM"] = "Z9Y8X7W6V5"
        self.args.evidence = str(self.root / "evidence-team")
        self.assertRefusedBeforeSigning("not found in the signing keychain")

    def test_executable_without_sandbox_entitlement_fails_without_package_or_receipt(self):
        # The helper's executable carries its bundle's signature, so the defect is in signing the bundle.
        os.environ["MOCK_DROP_SANDBOX"] = "Helper (Renderer).app"
        with self.assertRaisesRegex(mas.SigningError,
                                    r"without the sandbox entitlement: .*Helper \(Renderer\)\.app/Contents/MacOS"):
            self.release()
        self.assertFalse(self.receipt().exists())
        self.assertFalse((Path(self.args.output) / mas.PACKAGE).exists())
        self.assertEqual([c for c in self.calls() if c[0] == "productbuild"], [])

    def assertRefusedAfterSigning(self, pattern):
        with self.assertRaisesRegex(mas.SigningError, pattern):
            self.release()
        self.assertFalse(self.receipt().exists())
        self.assertFalse((Path(self.args.output) / mas.PACKAGE).exists())
        self.assertEqual([c for c in self.calls() if c[0] == "productbuild"], [])

    # G1 g182: the read-back is exactly one XML plist (nothing after it is dropped), and it equals the file each object
    # was signed with, every key, not only the sandbox. A library signed without entitlements must read back none.
    def test_a_second_plist_after_the_read_back_refuses_the_package(self):
        os.environ["MOCK_ENT_TRAILER"] = "Helper (Renderer).app/Contents/MacOS|plist"
        self.assertRefusedAfterSigning(r"something other than one XML plist .*Helper \(Renderer\)\.app/Contents/MacOS")

    def test_trailing_junk_after_the_read_back_refuses_the_package(self):
        os.environ["MOCK_ENT_TRAILER"] = "Helper (Renderer).app/Contents/MacOS|junk"
        self.assertRefusedAfterSigning(r"something other than one XML plist .*Helper \(Renderer\)\.app/Contents/MacOS")

    # A helper's executable carries its bundle's signature (run 49929560182), so these defects are in signing the bundle.
    def test_a_helper_without_inherit_refuses_the_package(self):
        os.environ["MOCK_DROP_KEY"] = "Helper (GPU).app|com.apple.security.inherit"
        self.assertRefusedAfterSigning(r"differ from the signing file: .*Helper \(GPU\)\.app/Contents/MacOS.*: "
                                       r"missing \['com\.apple\.security\.inherit'\], extra \[\], changed \[\]")

    def test_an_entitlement_read_back_as_integer_1_refuses_the_package(self):
        # G1 g183: Python has True == 1; the plist types differ, and the signer compares those.
        os.environ["MOCK_INT_KEY"] = "Helper (GPU).app|com.apple.security.inherit"
        self.assertRefusedAfterSigning(r"differ from the signing file: .*Helper \(GPU\)\.app/Contents/MacOS.*: "
                                       r"missing \[\], extra \[\], changed \['com\.apple\.security\.inherit'\]")

    def test_an_extra_entitlement_on_an_executable_refuses_the_package(self):
        os.environ["MOCK_ADD_KEY"] = "vendor/runtime|com.apple.security.network.server"
        self.assertRefusedAfterSigning(r"differ from the signing file: .*vendor/runtime: "
                                       r"missing \[\], extra \['com\.apple\.security\.network\.server'\], changed \[\]")

    def test_entitlements_on_a_library_signed_without_them_refuse_the_package(self):
        os.environ["MOCK_ADD_KEY"] = "libffmpeg.dylib|com.apple.security.cs.disable-library-validation"
        self.assertRefusedAfterSigning(r"differ from the signing file: .*libffmpeg\.dylib: "
                                       r"missing \[\], extra \['com\.apple\.security\.cs\.disable-library-validation'\]")

    def test_a_bundle_without_a_signable_main_executable_is_refused_before_signing(self):
        helper = self.app / "Contents/Frameworks/HypeProof Studio Helper (GPU).app"
        info = helper / "Contents/Info.plist"
        original = info.read_bytes()
        cases = [
            ("missing", {"CFBundleExecutable": "Gone"}, r"not a signable Mach-O: .*Helper \(GPU\)\.app/Contents/MacOS/Gone"),
            ("not-a-name", {"CFBundleExecutable": "../MacOS/HypeProof Studio Helper (GPU)"}, "not a file name"),
            ("empty", {"CFBundleExecutable": ""}, "not a file name"),
            ("not-a-string", {"CFBundleExecutable": 1}, "not a file name"),
            ("no-info", None, r"without a readable Contents/Info\.plist: .*Helper \(GPU\)\.app"),
        ]
        for kind, keys, pattern in cases:
            with self.subTest(kind=kind):
                if keys is None:
                    info.unlink()
                else:
                    info.write_bytes(plistlib.dumps({**plistlib.loads(original), **keys}))
                self.args.evidence = str(self.root / f"evidence-{kind}")
                try:
                    self.assertRefusedBeforeSigning(pattern)
                finally:
                    info.write_bytes(original)

    # G1 g185: bundles are found by walking the package, not from the Mach-O list, so a helper with no Mach-O left is
    # still checked; and the main executable must be a regular Mach-O file at that exact path.
    def test_a_helper_whose_executable_is_a_script_absent_a_symlink_or_a_directory_is_refused_before_signing(self):
        helper = self.app / "Contents/Frameworks/HypeProof Studio Helper (GPU).app"
        executable = helper / "Contents/MacOS/HypeProof Studio Helper (GPU)"
        original = executable.read_bytes()
        expected = r"not a signable Mach-O: .*Helper \(GPU\)\.app/Contents/MacOS/HypeProof Studio Helper \(GPU\)$"

        def restore():
            if executable.is_symlink() or executable.exists():
                executable.unlink()
            executable.write_bytes(original)
            executable.chmod(0o755)

        for kind in ("script", "absent", "symlink"):
            with self.subTest(kind=kind):
                if kind == "script":
                    executable.write_bytes(b"#!/bin/sh\nexit 0\n")
                elif kind == "absent":
                    executable.unlink()
                else:
                    # A symlink to a Mach-O inside the same bundle is still not the regular file codesign signs.
                    (helper / "Contents/MacOS/real").write_bytes(original)
                    executable.unlink()
                    executable.symlink_to("real")
                self.args.evidence = str(self.root / f"evidence-{kind}")
                try:
                    if kind != "symlink":
                        self.assertNotIn(helper, mas.code_objects(self.app))
                    self.assertRefusedBeforeSigning(expected)
                finally:
                    restore()
                    (helper / "Contents/MacOS/real").unlink(missing_ok=True)
        with self.subTest(kind="directory"):
            # Foo.bundle.app: by the name fallback its executable is Contents/MacOS/Foo.bundle, here a directory that
            # holds a Mach-O and so is itself in the Mach-O list.
            tool = self.app / "Contents/Frameworks/Tool.bundle.app"
            (tool / "Contents").mkdir(parents=True)
            (tool / "Contents/Info.plist").write_bytes(plistlib.dumps({"CFBundleIdentifier": "ai.hypeproof.studio.tool"}))
            self.native("Contents/Frameworks/Tool.bundle.app/Contents/MacOS/Tool.bundle/Contents/MacOS/Tool")
            self.args.evidence = str(self.root / "evidence-directory")
            try:
                self.assertIn(tool / "Contents/MacOS/Tool.bundle", mas.code_objects(self.app))
                self.assertRefusedBeforeSigning(r"not a signable Mach-O: .*Tool\.bundle\.app/Contents/MacOS/Tool\.bundle$")
            finally:
                shutil.rmtree(tool)

    # Apple 90255, studio-mas-build 49939115536 (0600) and 49960051602 (0604): the package installs as root:wheel, so
    # everything must be readable by every user, the group included. mas-prepare.py widens the bits; the signer refuses
    # before signing and again before packaging.
    def test_a_path_not_every_user_can_read_is_refused_before_signing(self):
        manifest = self.app / "Contents/Resources/app/extensions/chat/package.json"
        manifest.write_bytes(b"{}")
        folder = self.app / "Contents/Resources/app/extensions/chat/dist"
        for kind, path, mode in (("file", manifest, 0o600), ("directory", folder, 0o700),
                                 ("file without group read", manifest, 0o604),
                                 ("directory without group search", folder, 0o745)):
            with self.subTest(kind=kind):
                path.chmod(mode)
                self.args.evidence = str(self.root / f"evidence-{kind}")
                try:
                    self.assertRefusedBeforeSigning(
                        rf"Apple 90255\): HypeProof Studio\.app/{path.relative_to(self.app)} \({oct(mode)}\)")
                    self.assertEqual(self.calls(), [])
                finally:
                    path.chmod(0o755 if path.is_dir() else 0o644)

    # G1 g189: containment comes before anything in the app is read or written, and a walk error is a refusal.
    def test_a_linked_profile_destination_is_refused_before_anything_is_read_or_written(self):
        destination = self.app / "Contents/embedded.provisionprofile"
        outside = self.root / "outside.provisionprofile"
        outside.write_bytes(b"outside")
        outside.chmod(0o600)
        info = self.app / "Contents/Info.plist"
        before = info.read_bytes()
        cases = ((outside, r"symlink leaves the app: HypeProof Studio\.app/Contents/embedded\.provisionprofile"),
                 ("Info.plist", r"a path the signer writes is, or is under, a symlink: Contents/embedded\.provisionprofile"))
        for target, pattern in cases:
            with self.subTest(target=str(target)):
                destination.symlink_to(target)
                try:
                    self.assertRefusedBeforeSigning(pattern)
                    self.assertEqual(self.calls(), [])
                finally:
                    destination.unlink()
                self.assertEqual((outside.read_bytes(), stat.S_IMODE(outside.stat().st_mode)), (b"outside", 0o600))
                self.assertEqual(info.read_bytes(), before)

    def test_a_directory_the_walk_cannot_list_is_refused_before_signing(self):
        # Others may list it (0105), so a check that skips what it cannot read would pass it and miss the 0600 child.
        locked = self.app / "Contents/Resources/app/extensions/chat/locked"
        locked.mkdir()
        (locked / "secret.json").write_bytes(b"{}")
        (locked / "secret.json").chmod(0o600)
        locked.chmod(0o105)
        self.addCleanup(locked.chmod, 0o755)
        self.assertRefusedBeforeSigning(f"cannot list {re.escape(str(locked))}")
        self.assertEqual(self.calls(), [])

    # studio-mas-build 49960051602: the app passed an o+r check and Apple refused the package for package.json at 0604.
    # The signer reads the modes the package itself records, so such a package fails here, before Apple sees it.
    def test_a_package_entry_not_every_user_can_read_is_refused_without_a_receipt(self):
        product = "./HypeProof Studio.app/Contents/Resources/app/product.json"
        current = "./HypeProof Studio.app/Contents/Frameworks/Electron Framework.framework/Versions/Current"
        cases = (("100604", product, r"ai\.hypeproof\.studio\.pkg:\./HypeProof Studio\.app/Contents/Resources/app/"
                                     r"product\.json \(0o100604\)"),
                 ("100640", product, r"product\.json \(0o100640\)"),
                 ("40751", "./HypeProof Studio.app/Contents/Resources", r"Contents/Resources \(0o40751\)"),
                 ("120700", current, r"Versions/Current \(0o120700\)"),
                 ("40700", ".", r"ai\.hypeproof\.studio\.pkg:\. \(0o40700\)"),
                 # "." is exempt only at mode exactly 0; any other mode is held to the directory rule (G1 g197).
                 ("444", ".", r"ai\.hypeproof\.studio\.pkg:\. \(0o444\)"))
        for number, (mode, path, pattern) in enumerate(cases):
            with self.subTest(mode=mode, path=path):
                os.environ["MOCK_BOM_EXTRA"] = f"{mode}:{path}"
                self.args.output, self.args.evidence = (str(self.root / f"{name}-{number}") for name in ("dist", "evidence"))
                with self.assertRaisesRegex(mas.SigningError, r"package entries not readable by every user, so root-only "
                                                              r"once installed \(Apple 90255\): .*" + pattern):
                    self.release()
                self.assertFalse(self.receipt().exists())
                # The refused package stays beside the failure as evidence; no receipt makes it releasable.
                self.assertTrue((Path(self.args.output) / mas.PACKAGE).exists())

    def refused_package(self, variable, value, pattern):
        os.environ[variable] = value
        self.args.output, self.args.evidence = (str(self.root / f"{name}-{variable}-{len(self.calls())}")
                                                for name in ("dist", "evidence"))
        try:
            with self.assertRaisesRegex(mas.SigningError, pattern):
                self.release()
        finally:
            os.environ.pop(variable)
        self.assertFalse(self.receipt().exists())

    # G1 g197: every row has an octal mode, numeric uid and gid and a nonempty path, or the package is refused.
    def test_a_bom_row_that_does_not_parse_is_refused(self):
        app = "./HypeProof Studio.app"
        for value in ("not a bom line", "rw-r--r--\t0\t0\t./x", "100644\t0\t0\t", "100644\troot\t0\t./x",
                      "100644\t0\t\t./x", "100644\t0\t0"):
            with self.subTest(value=value):
                self.refused_package("MOCK_BOM_RAW", value, r"cannot read a Bom line of ai\.hypeproof\.studio\.pkg: "
                                                            + re.escape(repr(value)))
        with self.subTest(value="a path listed twice"):
            self.refused_package("MOCK_BOM_RAW", f"40755\t0\t0\t{app}", r"listed twice in the package Bom: "
                                                                         r"\./HypeProof Studio\.app$")

    # G1 g197: a listing holding only ".", one nonempty Bom hiding a component without one, and a Bom that is not the
    # signed app are all refusals: the rows must be exactly "." plus every path of the app.
    def test_a_package_that_does_not_hold_exactly_the_signed_app_is_refused(self):
        product = "./HypeProof Studio.app/Contents/Resources/app/product.json"
        cases = (("MOCK_BOM_ROOT_ONLY", "1", r"the package Bom is not the signed app: missing [1-9][0-9]* "
                                             r"\(\./HypeProof Studio\.app, .*extra 0 \(\)"),
                 ("MOCK_BOM_DROP", product, r"missing 1 \(\./HypeProof Studio\.app/Contents/Resources/app/product\.json\), "
                                            r"extra 0 \(\)"),
                 ("MOCK_BOM_EXTRA", "100644:./HypeProof Studio.app/Contents/extra.json",
                  r"missing 0 \(\), extra 1 \(\./HypeProof Studio\.app/Contents/extra\.json\)"),
                 ("MOCK_BOM_EXTRA", "100644:./Other.app", r"extra 1 \(\./Other\.app\)"),
                 ("MOCK_NO_BOM", "1", r"component ai\.hypeproof\.studio\.pkg has no Bom"),
                 ("MOCK_EXTRA_COMPONENT", "1", r"component second\.pkg has no Bom"))
        for variable, value, pattern in cases:
            with self.subTest(variable=variable, value=value):
                self.refused_package(variable, value, pattern)

    def test_an_unreadable_file_written_by_signing_is_refused_before_packaging(self):
        os.environ["MOCK_SEAL_MODE"] = "600"
        self.assertRefusedAfterSigning(r"Apple 90255\): HypeProof Studio\.app/Contents/_CodeSignature/CodeResources \(0o600\)")

    # studio-mas-build 49948415598: the store lane's umask 077 reached codesign, whose seals came out 0600.
    def test_files_signing_creates_are_readable_under_the_lanes_umask_and_the_umask_comes_back(self):
        os.environ["MOCK_SEAL_MODE"] = "umask"
        previous = os.umask(0o077)
        try:
            self.release()
            after = os.umask(0o077)
        finally:
            os.umask(previous)
        self.assertEqual(after, 0o077, "the caller's umask must come back")
        self.assertEqual(stat.S_IMODE((self.app / "Contents/_CodeSignature/CodeResources").stat().st_mode), 0o644)
        self.assertTrue((Path(self.args.output) / mas.PACKAGE).exists())

    def test_the_callers_umask_comes_back_when_signing_fails(self):
        os.environ["MOCK_SEAL_MODE"] = "600"
        previous = os.umask(0o077)
        try:
            with self.assertRaisesRegex(mas.SigningError, r"Apple 90255\)"):
                self.release()
            after = os.umask(0o077)
        finally:
            os.umask(previous)
        self.assertEqual(after, 0o077)

    def test_the_embedded_profile_is_readable_whatever_the_umask(self):
        previous = os.umask(0o077)
        try:
            self.release()
        finally:
            os.umask(previous)
        self.assertEqual(stat.S_IMODE((self.app / "Contents/embedded.provisionprofile").stat().st_mode), 0o644)

    def test_the_prepare_job_runs_the_real_codesign_check_before_the_store_job(self):
        # The mocked codesign hid two real-signing defects (runs 49850054332, 49929560182); the real-codesign check
        # must stay required on macOS before any store signing.
        text = (mas.ROOT / ".github/workflows/studio-mas-build.yml").read_text()
        prepare, _, store = text.partition("\n  store:\n")
        self.assertIn("needs: prepare", store)
        self.assertIn("runs-on: macos-", prepare)
        step = prepare.partition("- name: Check the MAS signer with the real codesign")[2]
        self.assertTrue(step, "the prepare job has no real-codesign step")
        step = step.partition("\n      - ")[0]
        self.assertIn('HPS_REQUIRE_REAL_CODESIGN: "1"', step)
        self.assertIn("python3 scripts/release/test/test_macos_sign_mas_codesign.py", step)
        self.assertNotIn("continue-on-error", step)
        self.assertNotIn("if:", step)

    def test_distribution_stamp_must_be_exactly_mas(self):
        for value in (None, "direct", "MAS", "", True, 1, [], {"mode": "mas"}):
            with self.subTest(value=value):
                self.product["hpsDistribution"] = value
                self.write_product()
                with self.assertRaisesRegex(mas.SigningError, "hpsDistribution=mas"):
                    mas.check_bundle(self.app, self.args)
        del self.product["hpsDistribution"]
        self.write_product()
        with self.assertRaisesRegex(mas.SigningError, "hpsDistribution=mas"):
            mas.check_bundle(self.app, self.args)

    def test_direct_bundle_refused_before_tools_or_mutations_in_both_modes(self):
        self.product["hpsDistribution"] = "direct"
        self.write_product()
        info = self.app / "Contents/Info.plist"
        before = info.read_bytes()
        for development in (False, True):
            with self.subTest(development=development):
                self.args.development = development
                self.assertRefusedBeforeSigning("hpsDistribution=mas")
                self.assertEqual(self.calls(), [])
                self.assertEqual(info.read_bytes(), before)
                self.assertFalse((self.app / "Contents/embedded.provisionprofile").exists())
                self.assertFalse(Path(self.args.output).exists())
                self.assertFalse(Path(self.args.evidence).exists())

    def test_cli_entries_refused_before_tools_or_mutation_in_both_modes(self):
        cli_dir = self.app / "Contents/Resources/app/bin"
        info = self.app / "Contents/Info.plist"
        before = info.read_bytes()
        for development in (False, True):
            self.args.development = development
            for kind in ("shell", "native", "renamed", "dangling-link", "directory-link", "outside-directory-link"):
                with self.subTest(development=development, kind=kind):
                    entry = cli_dir / (".launcher" if kind == "renamed" else "hypeproof-studio")
                    # Containment is checked first (G1 g189): a link out of the app is refused as that.
                    reason = "symlink leaves the app" if kind == "outside-directory-link" else "command-line entry"
                    if kind == "directory-link":
                        cli_dir.rmdir()
                        cli_dir.symlink_to("missing-bin", target_is_directory=True)
                    elif kind == "outside-directory-link":
                        cli_dir.rmdir()
                        cli_dir.symlink_to(self.root / "missing-bin", target_is_directory=True)
                    elif kind == "dangling-link":
                        entry.symlink_to("missing-cli")
                    else:
                        entry.write_bytes(b"\xcf\xfa\xed\xfe" if kind == "native" else b"#!/bin/sh\nexit 0\n")
                    try:
                        with self.assertRaisesRegex(mas.SigningError, reason):
                            mas.check_bundle(self.app, self.args)
                        self.assertRefusedBeforeSigning(reason)
                        self.assertEqual(self.calls(), [])
                        self.assertEqual(info.read_bytes(), before)
                        self.assertFalse((self.app / "Contents/embedded.provisionprofile").exists())
                        self.assertFalse(Path(self.args.output).exists())
                        self.assertFalse(Path(self.args.evidence).exists())
                        self.assertTrue(cli_dir.is_symlink() if kind.endswith("directory-link")
                                        else entry.exists() or entry.is_symlink())
                    finally:
                        if kind.endswith("directory-link"):
                            cli_dir.unlink()
                            cli_dir.mkdir()
                        else:
                            entry.unlink()

    def test_squirrel_tunnel_and_marketplace_fail_before_signing(self):
        squirrel = self.app / "Contents/Frameworks/Squirrel.framework/Versions/A/Squirrel"
        squirrel.parent.mkdir(parents=True)
        squirrel.write_bytes(b"\xcf\xfa\xed\xfefixture")
        self.assertRefusedBeforeSigning("Squirrel updater present")
        squirrel.unlink()
        squirrel.parent.parent.parent.rename(self.root / "Squirrel.framework.removed")
        tunnel = self.app / "Contents/Resources/app/bin/hypeproof-studio-tunnel"
        tunnel.write_bytes(b"\xcf\xfa\xed\xfefixture")
        self.assertRefusedBeforeSigning("command-line entry present")
        tunnel.unlink()
        self.product["extensionsGallery"] = {"serviceUrl": "https://open-vsx.org/vscode/gallery"}
        self.write_product()
        self.assertRefusedBeforeSigning("extensionsGallery")

    def test_profile_must_match_team_app_mode_and_date(self):
        cases = [
            ({"TeamIdentifier": ["Z9Y8X7W6V5"]}, "different team"),
            ({"Entitlements": {"com.apple.application-identifier": f"{TEAM}.ai.hypeproof.other"}}, "not for"),
            ({"ExpirationDate": datetime.now() - timedelta(days=1)}, "expired"),
            ({"ProvisionedDevices": ["00006030-000459E22682001C"]}, "App Store profile"),
            ({"ProvisionsAllDevices": True}, "App Store profile"),
        ]
        for changes, pattern in cases:
            with self.subTest(pattern=pattern):
                self.write_profile(**changes)
                self.assertRefusedBeforeSigning(pattern)

    def test_development_mode_needs_apple_development_and_device_profile_and_builds_no_package(self):
        self.args.development = True
        self.args.installer_identity = None
        self.assertRefusedBeforeSigning("lists the test Mac")
        self.write_profile(ProvisionedDevices=["00006030-000459E22682001C"])
        self.assertRefusedBeforeSigning("not a Mac App Store development signing identity")
        os.environ.update(MOCK_APP_KIND="Apple Development", MOCK_SIGNED_KIND="Apple Development")
        self.release()
        receipt = json.loads(self.receipt().read_text())
        self.assertEqual(receipt["mode"], "development")
        self.assertEqual(receipt["signing"]["type"], "Apple Development")
        self.assertIsNone(receipt["artifact"])
        self.assertEqual([c for c in self.calls() if c[0] in {"productbuild", "pkgutil"}], [])

    def test_developer_id_policy_and_receipt_inputs_are_untouched_by_the_mas_files(self):
        self.assertEqual(sorted(p.name for p in direct.ENTITLEMENTS.glob("*.plist")),
                         ["app.plist", "jit.plist", "plugin.plist"])
        self.assertEqual(mas.ENTITLEMENTS.parent, direct.ENTITLEMENTS)
        app = self.app
        for path in [app, app / "Contents/Frameworks/HypeProof Studio Helper (Plugin).app",
                     app / "Contents/Frameworks/HypeProof Studio Helper.app"]:
            self.assertNotIn("/mas/", str(direct.entitlements(path, app)))
        self.assertEqual(direct.SCHEMA, "hps-macos-release-signing/v1")


if __name__ == "__main__":
    unittest.main(verbosity=2)
