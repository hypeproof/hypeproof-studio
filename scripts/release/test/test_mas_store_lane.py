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
        self.answers = {"--validate-app": (0, ACCEPTED), "--upload-app": (0, "UPLOAD SUCCEEDED with no errors")}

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
