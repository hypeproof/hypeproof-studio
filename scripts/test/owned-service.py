"""Run only a local stub Service. No credentials, network service or app is required."""
from pathlib import Path
import os
import socket
import subprocess
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[2]
RUNNER = ROOT / "scripts/studio-quiet/target/release/studio-quiet"
STUB = """#!/usr/bin/env python3
import http.server, sys, os, subprocess
from pathlib import Path
Path('invoked').write_text('yes')
port = int(sys.argv[sys.argv.index('--port') + 1])
assert sys.argv[1:5] == ['exec', '--', 'wrangler', 'dev']
if os.environ.get('EARLY'):
    sys.exit(9)
class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(503 if os.environ.get('FAIL') else 200)
        self.end_headers()
srv = http.server.HTTPServer(('127.0.0.1', port), Handler)
if os.environ.get('GRANDCHILD'):
    p = subprocess.Popen(['sleep', '25'])
    Path('nested').write_text(str(p.pid))
srv.serve_forever()
"""
START = """
set -eu
source "$ROOT/scripts/owned-service.sh"
trap service_stop EXIT
service_start "$ROOT" "$HOME" "$PORT" "$MODE"
service_ready "$PORT" "$DEADLINE" /v1/health
echo READY
"""


@unittest.skipUnless(RUNNER.is_file(), 'build studio-quiet in release mode first')
class ServiceTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        (self.home / "npm").write_text(STUB)
        (self.home / "npm").chmod(0o700)
        self.state = self.home / ".local/state/hypeproof-studio/services"
        self.addCleanup(self.stop)
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]

    def stop(self):
        for d in self.state.glob("run.*"):
            (d / "stop").touch()
        for _ in range(30):
            if not any(self.state.glob("run.*/running")):
                return
            time.sleep(.1)
        self.fail("owned process still running")

    def invoke(self, script=START, **env):
        return subprocess.run(["/bin/bash", "-c", script], cwd=self.home, text=True,
                              capture_output=True, timeout=15,
                              env=dict(HOME=str(self.home), ROOT=str(ROOT), MODE="temporary",
                                       PATH=str(self.home)+":"+os.environ["PATH"],
                                       PORT=str(self.port), DEADLINE="5") | env)

    def test_occupied_port_is_not_adopted(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", self.port))
            s.listen(2)
            result = self.invoke()
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse((self.home / "invoked").exists())
            self.assertNotIn("READY", result.stdout)
            self.assertTrue(s.getsockname())

    def test_startup_failures(self):
        for flags in [dict(EARLY="1"), dict(FAIL="1", DEADLINE="2")]:
            with self.subTest(flags=flags):
                result = self.invoke(**flags)
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn("READY", result.stdout)
                self.assertFalse(any(self.state.glob("run.*/running")))

    def test_cleanup_only_owned_group(self):
        with subprocess.Popen(["sleep", "20"]) as peer:
            try:
                result = self.invoke(GRANDCHILD="1")
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn("READY", result.stdout)
                pid = int((self.home / "nested").read_text())
                for _ in range(30):
                    try:
                        os.kill(pid, 0)
                    except ProcessLookupError:
                        break
                    time.sleep(.1)
                else:
                    self.fail("child survived service cleanup")
                self.assertIsNone(peer.poll())
            finally:
                peer.terminate()

    def test_duplicate_start_and_stop_marker(self):
        # Both owners remain present for the entire fixture.
        script = START + """
: >"$SERVICE_RUN/retain"
(
    source "$ROOT/scripts/owned-service.sh"
    service_start "$ROOT" "$HOME" "$PORT" temporary
    if service_ready "$PORT" 2 /v1/health; then service_stop; exit 1; fi
    service_stop
)
[[ -f "$SERVICE_RUN/running" ]]
: >"$SERVICE_RUN/stop"
wait "$SERVER_PID" || true
[[ ! -e "$SERVICE_RUN/running" ]]
"""
        result = self.invoke(script, MODE="stack")
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_missing_owner_refuses_to_launch(self):
        run = self.home / 'empty'
        run.mkdir()
        result = subprocess.run([RUNNER, "--local-service", run, "2147483647", str(self.port), "temporary"],
                                cwd=self.home, env={"PATH": str(self.home)+":"+os.environ["PATH"]},
                                timeout=3, capture_output=True)
        self.assertEqual(result.returncode, 130)
        self.assertFalse((self.home / "invoked").exists())

    def test_callers_share_the_supervisor(self):
        for name in ("dev-stack", "review-pr", "preview-profile"):
            src = (ROOT / f"scripts/{name}.sh").read_text()
            self.assertNotIn('pkill -f "wrangler', src)
            self.assertNotIn('STARTED_BY_US', src)
            self.assertIn("service_ready ", src)
            self.assertIn("service_stop", src)


if __name__ == "__main__":
    unittest.main()
