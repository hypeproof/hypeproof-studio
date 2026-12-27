#!/usr/bin/env python3
"""The Mac App Store signer's sign and check path with the real /usr/bin/codesign and an ad-hoc identity ("-").

The mocked codesign in test_macos_sign_mas.py hid two real-signing defects: entitlements read back with codesign's
stderr line (studio-mas-build 49850054332 attempt 3), and an app executable that carried its bundle's signature, not
the file it was signed with alone (49929560182), and seals written 0600 under the store lane's umask
(49948415598). The package check reads a real productbuild package's Bom with the real pkgutil and lsbom, because the
mocked tools cannot show what productbuild records (49960051602). This test builds a tiny app (a main executable, one helper app with
no CFBundleExecutable like the real Electron helpers, one dylib and one standalone executable), runs sign_objects and
verify with the real tools, and reads every object's entitlements back with codesign itself.

Ad-hoc signatures carry no certificate, so only the Authority and TeamIdentifier lines of
`codesign --display --verbose=4` are supplied here (the mocked controls check that rule). Signing, the entitlements
read-back, the exact comparison and `codesign --verify --deep --strict` are real. NOT evidence of an Apple-signed
package, App Store validation or a sandboxed launch.

macOS only. HPS_REQUIRE_REAL_CODESIGN=1 (the studio-mas-build prepare job sets it) makes a missing macOS, codesign, C
compiler, productbuild, pkgutil or lsbom an error instead of a skip.
"""
import argparse
import importlib.util
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("macos_sign_mas", HERE.parent / "macos-sign-mas.py")
mas = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mas)
TEAM = "A1B2C3D4E5"
KIND = "Apple Distribution"
CODESIGN = Path("/usr/bin/codesign")


def entitlements(path):
    """What the real codesign reads back from a signed object, parsed independently of the signer."""
    result = subprocess.run([str(CODESIGN), "--display", "--entitlements", "-", "--xml", str(path)],
                            capture_output=True, timeout=60, check=True)
    return plistlib.loads(result.stdout, fmt=plistlib.FMT_XML) if result.stdout.strip() else {}


class RealCodesign(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cc = shutil.which("cc")
        missing = [name for name, ok in (("macOS", sys.platform == "darwin"), (str(CODESIGN), CODESIGN.exists()),
                                         ("cc", cls.cc is not None), *((tool, shutil.which(tool) is not None)
                                         for tool in ("productbuild", "pkgutil", "lsbom"))) if not ok]
        if missing:
            if os.environ.get("HPS_REQUIRE_REAL_CODESIGN") == "1":
                raise AssertionError(f"the real-codesign check is required here, but this host lacks {missing}")
            raise unittest.SkipTest(f"needs {missing}")

    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="hps-mas-codesign-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        build = self.root / "build"
        build.mkdir()
        (build / "main.c").write_text("int main(void) { return 0; }\n")
        (build / "lib.c").write_text("int hps_fixture(void) { return 1; }\n")
        subprocess.run([self.cc, "-o", build / "exe", build / "main.c"], check=True, capture_output=True)
        subprocess.run([self.cc, "-dynamiclib", "-o", build / "libfixture.dylib", build / "lib.c"],
                       check=True, capture_output=True)
        self.app = self.root / "Fixture.app"
        self.helper = self.app / "Contents/Frameworks/Fixture Helper (GPU).app"
        self.main_exe = self.app / "Contents/MacOS/Fixture"
        self.helper_exe = self.helper / "Contents/MacOS/Fixture Helper (GPU)"
        self.dylib = self.app / "Contents/Frameworks/libfixture.dylib"
        self.runtime = self.app / "Contents/Resources/app/vendor/runtime"
        for target, source in ((self.main_exe, "exe"), (self.helper_exe, "exe"), (self.runtime, "exe"),
                               (self.dylib, "libfixture.dylib")):
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(build / source, target)
        (self.app / "Contents/Info.plist").write_bytes(plistlib.dumps({
            "CFBundleExecutable": "Fixture", "CFBundleIdentifier": "ai.hypeproof.studio",
            "CFBundlePackageType": "APPL", "CFBundleShortVersionString": "2026.1217.0"}))
        # As the real helpers (run 49929560182): no CFBundleExecutable, so codesign takes the bundle's name.
        (self.helper / "Contents/Info.plist").write_bytes(plistlib.dumps({
            "CFBundleIdentifier": "ai.hypeproof.studio.helper", "CFBundleName": "Fixture Helper (GPU)",
            "CFBundlePackageType": "APPL"}))
        self.scratch = self.root / "evidence"
        self.scratch.mkdir()
        # The keychain is never opened for an ad-hoc identity; the path only fills the signer's command.
        self.args = argparse.Namespace(identity="-", keychain=str(self.root / "unused.keychain-db"), team_id=TEAM)
        self.signed = []
        real_run = mas.run

        def run(*command, **options):
            output = real_run(*command, **options)
            words = [str(word) for word in command]
            if words[:1] == ["codesign"] and "--sign" in words:
                self.signed.append(Path(words[-1]))
            if words[:3] == ["codesign", "--display", "--verbose=4"]:
                output += f"\nAuthority={KIND}: Fixture ({TEAM})\nTeamIdentifier={TEAM}\n"
            return output

        runner = patch.object(mas, "run", run)
        runner.start()
        self.addCleanup(runner.stop)

    def sign_and_verify(self):
        objects = mas.code_objects(self.app)
        main, policies = mas.sign_objects(self.app, objects, self.args, self.scratch)
        mas.verify(self.app, objects, self.args, KIND, policies)
        return objects, main

    def test_every_object_reads_back_exactly_the_file_its_signature_carries(self):
        objects, main = self.sign_and_verify()
        self.assertEqual(set(objects), {self.app, self.main_exe, self.helper, self.helper_exe, self.dylib,
                                        self.runtime})
        # A bundle's main executable is signed only by its bundle, after everything inside it.
        self.assertEqual(sorted(self.signed), sorted([self.dylib, self.runtime, self.helper, self.app]))
        self.assertEqual(self.signed[-1], self.app)
        self.assertLess(self.signed.index(self.helper), self.signed.index(self.app))
        app_file = plistlib.loads(Path(main).read_bytes())
        inherit = plistlib.loads((mas.ENTITLEMENTS / "inherit.plist").read_bytes())
        expected = {self.app: app_file, self.main_exe: app_file, self.helper: inherit, self.helper_exe: inherit,
                    self.runtime: inherit, self.dylib: {}}
        for path, values in expected.items():
            with self.subTest(path=str(path.relative_to(self.root))):
                self.assertEqual(mas.plist_bytes(entitlements(path)), mas.plist_bytes(values))
        # codesign resolves the helper's main executable by the bundle's name.
        shown = subprocess.run([str(CODESIGN), "--display", "--verbose=2", str(self.helper)],
                               capture_output=True, text=True, timeout=60, check=True)
        self.assertIn(f"Executable={self.helper_exe}", shown.stderr)

    # studio-mas-build 49948415598: the store lane's umask 077 reached codesign, and its _CodeSignature files came out
    # 0600, which a root install cannot let the user read (Apple 90255). The signer signs under install_umask().
    def test_signing_under_the_lanes_umask_leaves_everything_readable_only_inside_install_umask(self):
        mas.check_tree(self.app)  # the unsigned fixture is readable, so whatever check_tree finds below is codesign's
        previous = os.umask(0o077)
        try:
            with mas.install_umask():
                self.sign_and_verify()
            mas.check_tree(self.app)
            # Control: the same signing under the lane's umask, without install_umask, leaves unreadable seals.
            for seal in sorted(self.app.rglob("_CodeSignature")):
                shutil.rmtree(seal)
            self.sign_and_verify()
            with self.assertRaisesRegex(mas.SigningError, r"Apple 90255\): Fixture\.app/.*_CodeSignature"):
                mas.check_tree(self.app)
        finally:
            os.umask(previous)

    # studio-mas-build 49960051602: the package recorded package.json as 0604, readable by others but not the group of
    # a root:wheel install, and Apple refused it (90255). check_package reads the real tools' Distribution and Bom: the
    # 0604 file is refused by name, and the same app with the file at 0644 (the control) passes with the exact count,
    # its "." root at mode 0 included; a path the package does not hold is refused.
    def test_the_package_check_reads_the_modes_a_real_productbuild_records(self):
        manifest = self.app / "Contents/Resources/app/package.json"
        manifest.write_text("{}")
        self.sign_and_verify()
        for mode in (0o604, 0o644):
            with self.subTest(mode=oct(mode)):
                manifest.chmod(mode)
                pkg = self.root / f"fixture-{mode:o}.pkg"
                subprocess.run(["productbuild", "--component", str(self.app), "/Applications", str(pkg)],
                               check=True, capture_output=True, timeout=300)
                if mode == 0o604:
                    with self.assertRaisesRegex(mas.SigningError, r"Apple 90255\): [^ ]+\.pkg:\./Fixture\.app/Contents/"
                                                                  r"Resources/app/package\.json \(0o100604\)$"):
                        mas.check_package(pkg, self.app)
                else:
                    # The payload root, the app, and every directory, file and symlink below it: the exact set.
                    below = sum(len(dirs) + len(files) for _, dirs, files in os.walk(self.app))
                    self.assertEqual(mas.check_package(pkg, self.app), 1 + 1 + below)
                    # G1 g197: the real Bom must be exactly the app, so a path the package lacks is refused.
                    late = self.app / "Contents/Resources/app/late.json"
                    late.write_text("{}")
                    try:
                        with self.assertRaisesRegex(mas.SigningError, r"the package Bom is not the signed app: missing 1 "
                                                                      r"\(\./Fixture\.app/Contents/Resources/app/late\.json\), "
                                                                      r"extra 0 \(\)"):
                            mas.check_package(pkg, self.app)
                    finally:
                        late.unlink()

    def test_a_real_signature_that_differs_from_its_file_is_refused(self):
        objects = mas.code_objects(self.app)
        main, policies = mas.sign_objects(self.app, objects, self.args, self.scratch)
        # Re-sign the standalone executable with the app's file, using the real tool. (Not the dylib: codesign embeds
        # no entitlements in a library, so one re-signed with them still reads back none; seen on mac2.)
        subprocess.run([str(CODESIGN), "--force", "--sign", "-", "--entitlements", str(main), str(self.runtime)],
                       check=True, capture_output=True, timeout=60)
        with self.assertRaisesRegex(mas.SigningError, r"entitlements differ from the signing file: "
                                                      r"Fixture\.app/Contents/Resources/app/vendor/runtime: "
                                                      r"missing \['com\.apple\.security\.inherit'\], "
                                                      r"extra \['com\.apple\.application-identifier'"):
            mas.verify(self.app, objects, self.args, KIND, policies)


if __name__ == "__main__":
    unittest.main(verbosity=2)
