"""play-upload.py against a local fake of the Google token endpoint and Android Publisher API."""
import base64
import hashlib
import http.server
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest

SCRIPT = Path(__file__).parents[1] / "scripts/play-upload.py"
PRODUCTION_TRACKS = (
    "production", "wear:production", "automotive:production", "tv:production",
    "android_xr:production", "google_play_games_pc:production", "future:production",
)


class FakePlay(http.server.BaseHTTPRequestHandler):
    calls = []
    fail_on = None
    reported_sha = None

    def log_message(self, *args):
        pass

    def handle_one(self, method):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else b""
        path = self.path
        FakePlay.calls.append((method, path.split("?")[0], self.headers.get("Authorization"), body))
        if FakePlay.fail_on and FakePlay.fail_on in path and method != "DELETE":
            return self.reply(400, {"error": {"message": "fixture refusal"}})
        if path == "/token":
            return self.reply(200, {"access_token": "fixture-token", "expires_in": 3600})
        if method == "POST" and path.endswith("/edits"):
            return self.reply(200, {"id": "edit-1"})
        if "/bundles" in path:
            sha = FakePlay.reported_sha or hashlib.sha256(body).hexdigest()
            return self.reply(200, {"versionCode": 1011, "sha256": sha})
        return self.reply(200, {})

    def reply(self, status, value):
        raw = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self):
        self.handle_one("POST")

    def do_PUT(self):
        self.handle_one("PUT")

    def do_DELETE(self):
        self.handle_one("DELETE")


class PlayUpload(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FakePlay)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"
        cls.dir = tempfile.TemporaryDirectory()
        root = Path(cls.dir.name)
        key = root / "key.pem"
        subprocess.run(["openssl", "genrsa", "-out", str(key), "2048"], check=True, capture_output=True)
        cls.public = root / "public.pem"
        subprocess.run(["openssl", "rsa", "-in", str(key), "-pubout", "-out", str(cls.public)], check=True, capture_output=True)
        cls.credentials = root / "sa.json"
        cls.credentials.write_text(json.dumps({"client_email": "uploader@example.iam.gserviceaccount.com", "private_key": key.read_text(), "token_uri": cls.base + "/token"}))
        cls.aab = root / "app.aab"
        cls.aab.write_bytes(b"fixture bundle bytes")

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.dir.cleanup()

    def setUp(self):
        FakePlay.calls, FakePlay.fail_on, FakePlay.reported_sha = [], None, None

    def run_upload(self, *extra, track="internal"):
        env = {**os.environ, "PLAY_UPLOAD_API": self.base}
        args = [sys.executable, str(SCRIPT), "--package", "com.example.app", "--track", track, "--aab", str(self.aab), "--credentials", str(self.credentials), *extra]
        return subprocess.run(args, capture_output=True, text=True, env=env)

    def test_commits_one_release_to_the_track_with_a_signed_service_account_assertion(self):
        receipt = Path(self.dir.name) / "receipt.json"
        result = self.run_upload("--release-name", "0.2.0 (1011)", "--receipt", str(receipt))
        self.assertEqual(result.returncode, 0, result.stderr)
        steps = [(m, p) for m, p, _, _ in FakePlay.calls]
        self.assertEqual(steps, [
            ("POST", "/token"),
            ("POST", "/androidpublisher/v3/applications/com.example.app/edits"),
            ("POST", "/upload/androidpublisher/v3/applications/com.example.app/edits/edit-1/bundles"),
            ("PUT", "/androidpublisher/v3/applications/com.example.app/edits/edit-1/tracks/internal"),
            ("POST", "/androidpublisher/v3/applications/com.example.app/edits/edit-1:commit"),
        ])
        # The JWT assertion verifies with the service account's public key.
        form = dict(p.split("=", 1) for p in FakePlay.calls[0][3].decode().split("&"))
        header, claims, signature = form["assertion"].split(".")
        pad = lambda s: base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
        self.assertEqual(json.loads(pad(claims))["scope"], "https://www.googleapis.com/auth/androidpublisher")
        sig = Path(self.dir.name) / "sig.bin"
        sig.write_bytes(pad(signature))
        verified = subprocess.run(["openssl", "dgst", "-sha256", "-verify", str(self.public), "-signature", str(sig)], input=f"{header}.{claims}".encode(), capture_output=True)
        self.assertEqual(verified.returncode, 0)
        self.assertTrue(all(a == "Bearer fixture-token" for _, p, a, _ in FakePlay.calls[1:]))
        self.assertEqual(FakePlay.calls[2][3], b"fixture bundle bytes")
        self.assertEqual(json.loads(FakePlay.calls[3][3]), {"track": "internal", "releases": [{"versionCodes": ["1011"], "status": "completed", "name": "0.2.0 (1011)"}]})
        value = json.loads(receipt.read_text())
        self.assertEqual((value["version_code"], value["outcome"], value["api_calls"]), (1011, "committed", 5))

    def test_keyless_access_token_skips_the_token_endpoint(self):
        env = {**os.environ, "PLAY_UPLOAD_API": self.base, "PLAY_ACCESS_TOKEN": "wif-token"}
        args = [sys.executable, str(SCRIPT), "--package", "com.example.app", "--track", "internal", "--aab", str(self.aab), "--access-token-env", "PLAY_ACCESS_TOKEN"]
        result = subprocess.run(args, capture_output=True, text=True, env=env)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("/token", [p for _, p, _, _ in FakePlay.calls])
        self.assertEqual(len(FakePlay.calls), 4)
        self.assertTrue(all(a == "Bearer wif-token" for _, _, a, _ in FakePlay.calls))

    def test_an_empty_access_token_is_refused_before_any_call(self):
        env = {**os.environ, "PLAY_UPLOAD_API": self.base, "PLAY_ACCESS_TOKEN": ""}
        args = [sys.executable, str(SCRIPT), "--package", "com.example.app", "--track", "internal", "--aab", str(self.aab), "--access-token-env", "PLAY_ACCESS_TOKEN"]
        result = subprocess.run(args, capture_output=True, text=True, env=env)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(FakePlay.calls, [])

    def test_production_needs_the_explicit_flag(self):
        for track in PRODUCTION_TRACKS:
            with self.subTest(track=track):
                FakePlay.calls = []
                result = self.run_upload(track=track)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("deliberate promotion", result.stderr)
                self.assertEqual(FakePlay.calls, [])

    def test_prefixed_production_is_refused_before_keyless_api_calls(self):
        env = {**os.environ, "PLAY_UPLOAD_API": self.base, "PLAY_ACCESS_TOKEN": "wif-token"}
        args = [sys.executable, str(SCRIPT), "--package", "com.example.app",
                "--track", "wear:production", "--aab", str(self.aab),
                "--access-token-env", "PLAY_ACCESS_TOKEN"]
        result = subprocess.run(args, capture_output=True, text=True, env=env)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("deliberate promotion", result.stderr)
        self.assertEqual(FakePlay.calls, [])

    def test_explicit_flag_allows_production_including_form_factor_tracks(self):
        for track in PRODUCTION_TRACKS:
            with self.subTest(track=track):
                FakePlay.calls = []
                result = self.run_upload("--allow-production", track=track)
                self.assertEqual(result.returncode, 0, result.stderr)
                updates = [json.loads(body) for method, _, _, body in FakePlay.calls if method == "PUT"]
                self.assertEqual([update["track"] for update in updates], [track])
                self.assertEqual(FakePlay.calls[-1][1].rsplit("/", 1)[-1], "edit-1:commit")

    def test_testing_tracks_remain_available_without_production_flag(self):
        for track in ("internal", "alpha", "beta", "wear:qa", "automotive:beta",
                      "tv:school-pilot", "preproduction", "wear:preproduction"):
            with self.subTest(track=track):
                FakePlay.calls = []
                result = self.run_upload(track=track)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertTrue(FakePlay.calls[-1][1].endswith(":commit"))

    def test_a_refused_track_update_deletes_the_edit_and_commits_nothing(self):
        FakePlay.fail_on = "/tracks/"
        result = self.run_upload()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("HTTP 400", result.stderr)
        methods = [(m, p.rsplit("/", 1)[-1]) for m, p, _, _ in FakePlay.calls]
        self.assertEqual(methods[-1], ("DELETE", "edit-1"))
        self.assertFalse(any(p.endswith(":commit") for _, p, _, _ in FakePlay.calls))

    def test_a_bundle_digest_mismatch_is_refused(self):
        FakePlay.reported_sha = "0" * 64
        result = self.run_upload()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Play received sha256", result.stderr)
        self.assertEqual(FakePlay.calls[-1][0], "DELETE")

    def test_validate_only_validates_then_discards(self):
        result = self.run_upload("--validate-only")
        self.assertEqual(result.returncode, 0, result.stderr)
        tails = [p.rsplit("/", 1)[-1] for _, p, _, _ in FakePlay.calls[-2:]]
        self.assertEqual(tails, ["edit-1:validate", "edit-1"])
        self.assertEqual(FakePlay.calls[-1][0], "DELETE")


if __name__ == "__main__":
    unittest.main()
