#!/usr/bin/env python3
"""Controls for mas-store-lane.py with mocked Apple tools and signing inputs.

Nothing here signs, validates or uploads: it proves the order of the steps, that a
rejection stops the lane, and that the private files are gone afterwards.
"""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("mas_store_lane", HERE.parent / "mas-store-lane.py")
lane = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lane)
SECRET = "fixture-only-private-key"
ACCEPTED = "VERIFY SUCCEEDED with no errors"
UUID = "7bd3dcfb-4bb7-4c52-b23d-3a8fbe313973"
# altool's upload output in studio-mas-build 49998390680 (job log timestamps removed; 64 of the 65 identical 90788
# warnings left out). Apple had the build, and the lane's old "no ERROR anywhere" rule called it a refusal.
RUN_49998390680 = """Running altool at path '/Applications/Xcode_27.2.app/Contents/SharedFrameworks/ContentDelivery.framework/Resources/altool'...

2026-12-17 07:22:11.065 ERROR: [ContentDelivery.Uploader.79510B1280] Failed to create URL for 'CDUploaderStateInfoResumeFilePath'. The file doesn’t exist. (4) The file doesn’t exist.
2026-12-17 07:22:11.067  INFO: [ContentDelivery.Uploader.79510B1280] 
==========================================
UPLOAD SUCCEEDED with no errors, 65 warnings
Delivery UUID: 7bd3dcfb-4bb7-4c52-b23d-3a8fbe313973
Transferred 153151300 bytes in 4.823 seconds (31.8MB/s, 254.031Mbps)
==========================================
2026-12-17 07:22:11.069  WARN: [altool.79510B1280] Incomplete Document Type Configuration. The CFBundleDocumentTypes dictionary array in the 'ai.hypeproof.studio' Info.plist should contain an LSHandlerRank value for the CFBundleTypeName 'Visual Basic script' entry. (90788)
   server_warning : 
      code : 90788
No errors, 65 warnings, uploading archive at '/Users/runner/work/_temp/mas-store/HypeProof-Studio-mas-arm64.pkg'.
"""


class MasStoreLaneControls(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.output = self.root / "mas-store"
        self.prepared = self.root / "mas-prepare.json"
        self.prepared.write_text(json.dumps({"source_sha": "1" * 40, "version": "2026.1213.0", "build_number": "12.1"}))
        self.env = {"GITHUB_ACTIONS": "true", "GITHUB_REPOSITORY": "hypeproof/hypeproof-studio", "GITHUB_REF": "refs/heads/main",
                    "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_SHA": "2" * 40, "GITHUB_RUN_ID": "1", "GITHUB_RUN_ATTEMPT": "1",
                    "RUNNER_TEMP": str(self.root), "APP_STORE_CONNECT_PRIVATE_KEY": SECRET,
                    "APP_STORE_CONNECT_KEY_ID": "KEY", "APP_STORE_CONNECT_ISSUER_ID": "ISSUER", "PATH": os.environ["PATH"]}
        self.steps = []
        self.answers = {"--validate-app": (0, ACCEPTED),
                        "--upload-app": (0, f"UPLOAD SUCCEEDED with no errors\nDelivery UUID: {UUID}\n")}

    def fake_run(self, argv, **kwargs):
        if argv[0] == "security":
            self.steps.append("delete-keychain")
            Path(argv[2]).unlink(missing_ok=True)
            return types.SimpleNamespace(returncode=0)
        if argv[0] == sys.executable:
            self.steps.append("sign")
            if self.sign_error:
                raise self.sign_error
            (self.output / lane.PACKAGE).write_bytes(b"signed package")
            return types.SimpleNamespace(returncode=0)
        self.assertEqual(argv[:2], ["xcrun", "altool"])
        self.assertNotIn(SECRET, " ".join(argv))
        self.steps.append(argv[2])
        code, text = self.answers[argv[2]]
        kwargs["stdout"].write(text.encode())
        return types.SimpleNamespace(returncode=code)

    def fake_load(self, private, keychain, checks, stage):
        keychain.write_text("keychain")
        checks["distribution_private_key_identity"] = True
        return private / "desktop.provisionprofile"

    def run_lane(self, *flags, sign_error=None, **env):
        self.sign_error = sign_error
        out = io.StringIO()
        argv = ["mas-store-lane.py", "--app", str(self.root / "HypeProof Studio.app"),
                "--prepare-receipt", str(self.prepared), "--output", str(self.output), *flags]
        umask = os.umask(0o077)
        try:
            with patch.dict(os.environ, {**self.env, **env}, clear=True), patch.object(sys, "argv", argv), \
                    patch.object(lane.mas_inputs, "load", self.fake_load), patch.object(lane.subprocess, "run", self.fake_run), \
                    contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
                code = lane.main()
        finally:
            os.umask(umask)
        receipt = json.loads((self.output / "mas-store-lane.json").read_text())
        self.assertNotIn(SECRET, out.getvalue() + json.dumps(receipt))
        self.assertEqual(receipt["cleanup"], {"keychain_absent": True, "private_directory_absent": True})
        self.assertEqual(list(self.root.glob("mas-store-*")), [])
        return code, receipt

    def test_validates_without_uploading_by_default(self):
        code, receipt = self.run_lane()
        self.assertEqual((code, self.steps), (0, ["sign", "--validate-app", "delete-keychain"]))
        self.assertEqual((receipt["signed"], receipt["validated"], receipt["uploaded"]), (True, True, False))

    def test_uploads_only_after_apple_accepts_the_package(self):
        code, receipt = self.run_lane("--upload")
        self.assertEqual((code, self.steps), (0, ["sign", "--validate-app", "--upload-app", "delete-keychain"]))
        self.assertTrue(receipt["uploaded"])
        self.assertEqual(receipt["delivery_uuid"], UUID)

    def reset(self):
        """Each case starts from no output, so one failing case cannot fail the next."""
        self.steps.clear()
        if self.output.exists():
            for path in self.output.iterdir():
                path.unlink()
            self.output.rmdir()

    # studio-mas-build 49998390680: Apple accepted the upload (banner and Delivery UUID) next to a stray ContentDelivery
    # ERROR line, and the lane recorded a refusal. Apple's banner and the UUID decide; the exit code still counts.
    def test_the_upload_verdict_is_apples_banner_and_delivery_uuid(self):
        cases = (("this run's exact output", 0, RUN_49998390680, True),
                 ("a FAILED banner at exit 0", 0, "UPLOAD FAILED with 1 error, 0 warnings\n", False),
                 ("this run's output at a nonzero exit", 1, RUN_49998390680, False),
                 ("SUCCEEDED without a Delivery UUID", 0, "UPLOAD SUCCEEDED with no errors\n", False),
                 ("both banners", 0, RUN_49998390680 + "UPLOAD FAILED with 1 error\n", False),
                 # G1 g203: a FAILED banner for either action refuses, even next to UPLOAD SUCCEEDED and a UUID.
                 ("VERIFY FAILED next to UPLOAD SUCCEEDED", 0, "VERIFY FAILED with 1 error, 0 warnings\n" + RUN_49998390680,
                  False),
                 ("the other action's banner", 0, f"VERIFY SUCCEEDED with no errors\nDelivery UUID: {UUID}\n", False))
        for name, code, text, accepted in cases:
            with self.subTest(case=name):
                self.reset()
                self.answers["--upload-app"] = (code, text)
                exit_code, receipt = self.run_lane("--upload")
                self.assertEqual(self.steps, ["sign", "--validate-app", "--upload-app", "delete-keychain"])
                self.assertEqual((exit_code, receipt["status"], receipt["uploaded"]),
                                 (0, "PASS", True) if accepted else (1, "FAIL", False))
                if accepted:
                    self.assertEqual(receipt["delivery_uuid"], UUID)
                else:
                    self.assertEqual(receipt["failed_stage"], "Apple upload")

    def test_the_validation_verdict_is_apples_banner(self):
        cases = (("a stray ERROR line next to VERIFY SUCCEEDED", 0,
                  "ERROR: [ContentDelivery.Uploader.1] Failed to create URL for 'CDUploaderStateInfoResumeFilePath'.\n"
                  "VERIFY SUCCEEDED with no errors, 65 warnings\n", True),
                 ("run 49960051602's refusal", 0, "VERIFY FAILED with 1 error, 65 warnings\n"
                  "ERROR: [altool.1] The installer package includes files that are only readable by the root user. (90255)\n",
                  False),
                 ("an upload banner", 0, f"UPLOAD SUCCEEDED with no errors\nDelivery UUID: {UUID}\n", False),
                 ("UPLOAD FAILED next to VERIFY SUCCEEDED", 0,
                  "VERIFY SUCCEEDED with no errors, 65 warnings\nUPLOAD FAILED with 1 error\n", False))
        for name, code, text, accepted in cases:
            with self.subTest(case=name):
                self.reset()
                self.answers["--validate-app"] = (code, text)
                exit_code, receipt = self.run_lane()
                self.assertEqual((exit_code, receipt["validated"]), (0, True) if accepted else (1, False))

    def test_a_rejection_stops_the_upload(self):
        for answer in [(1, "failed"), (0, "ERROR ITMS-90296: App sandbox not enabled")]:
            with self.subTest(answer=answer):
                self.steps.clear()
                self.answers["--validate-app"] = answer
                code, receipt = self.run_lane("--upload")
                self.assertEqual((code, self.steps), (1, ["sign", "--validate-app", "delete-keychain"]))
                self.assertEqual((receipt["status"], receipt["failed_stage"], receipt["uploaded"]), ("FAIL", "Apple validation", False))
                for path in self.output.iterdir():
                    path.unlink()
                self.output.rmdir()

    def test_a_signing_failure_never_reaches_apple(self):
        code, receipt = self.run_lane("--upload", sign_error=RuntimeError(SECRET))
        self.assertEqual((code, self.steps), (1, ["sign", "delete-keychain"]))
        self.assertEqual((receipt["failed_stage"], receipt["signed"]), ("signing", False))

    def test_runs_only_from_a_main_dispatch(self):
        for key, value in [("GITHUB_REF", "refs/heads/feature"), ("GITHUB_EVENT_NAME", "push"),
                           ("GITHUB_REPOSITORY", "someone/fork"), ("GITHUB_ACTIONS", "")]:
            with self.subTest(key=key), self.assertRaises(AssertionError):
                self.run_lane(**{key: value})
            self.assertEqual(self.steps, [])
            self.assertFalse(self.output.exists())


if __name__ == "__main__":
    unittest.main()
