"""Offline S4 shell entry tests. PATH includes no real curl or node."""
from pathlib import Path
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest

SOURCE = Path(__file__).resolve().parent
BINARY = SOURCE / "target/release/studio-build-health"
CURL = r'''
import os, sys, time
from pathlib import Path
mode = os.environ["CASE"]
args = sys.argv[1:]
log = Path(os.environ["LOG"])
if any(a.endswith("/session/open") for a in args):
    print("open", file=log.open("a"))
    if mode == "malformed":
        print('{"token":"synthetic-private"}')
    else:
        print('{"token":"synthetic-private","jti":"synthetic-id"}')
elif any(a.endswith("/session/close") for a in args):
    print("close", file=log.open("a"))
    print("200", end="")
    sys.exit(28 if mode == "bad-close" else 0)
else:
    assert "https://example.invalid/v1/profile" in args
    assert "synthetic-private" not in str(args)
    assert "HPS_CANARY_ISSUER" not in os.environ
    assert sys.stdin.read() == "Authorization: Bearer synthetic-private\n"
    limit = float(args[args.index("--max-time")+1])
    assert 0 < limit <= 5
    attempt = log.read_text().count("probe") + 1
    print("probe", limit, file=log.open("a"))
    if mode == "slow":
        time.sleep(4.5)
        print("200" if attempt >= 4 else "403", end="")
    elif mode == "transport" and attempt == 1:
        print("200", end="")
        sys.exit(28)
    elif mode == "cancel":
        time.sleep(.5)
        print("200", end="")
    else:
        print("200", end="")
'''


def executable(file, code):
    file.write_text("#!/bin/bash\n" + code + "\n")
    file.chmod(0o700)


class Readiness(unittest.TestCase):
    def run_case(self, mode, native):
        with tempfile.TemporaryDirectory(prefix="studio readiness ") as folder:
            root = Path(folder)
            lib = root / "scripts/studio-build-health"
            lib.mkdir(parents=True)
            (root / "tests/rehearsal").mkdir(parents=True)
            shutil.copy(SOURCE.parent / "run-sdk-contract.sh", lib.parent)
            if native:
                # Require the native path to work without the fallback file.
                for name in ("src/main.rs", "src/readiness.rs", "Cargo.toml", "Cargo.lock"):
                    (lib / name).parent.mkdir(exist_ok=True)
                    shutil.copy2(SOURCE / name, lib / name)
                target = lib / BINARY.relative_to(SOURCE)
                target.parent.mkdir(parents=True)
                shutil.copy(BINARY, target)
            else:
                shutil.copy(SOURCE / "readiness.py", lib)
            if mode == "broken":
                shutil.copy(SOURCE / "readiness.py", lib)
                executable(target, 'echo broken >>"$LOG"; exit 2')
            for tool in ("dirname", "python3"):
                (root / tool).symlink_to(sys.executable if tool == "python3" else shutil.which(tool))
            (root / "fake.py").write_text(CURL)
            executable(root / "curl", 'exec python3 -I -S "$CASE_ROOT/fake.py" "$@"')
            executable(root / "node", 'echo sdk >>"$LOG"')
            events = root / "events"
            events.touch()
            env = dict(PATH=folder, CASE_ROOT=folder, LOG=str(events), CASE=mode, PROD="https://example.invalid")
            if mode != "skip":
                env["HPS_CANARY_ISSUER"] = "synthetic-issuer"
            start = time.monotonic()
            with subprocess.Popen(["/bin/bash", "scripts/run-sdk-contract.sh"], cwd=root, env=env,
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) as process:
                if mode == "cancel":
                    while "probe" not in events.read_text() and time.monotonic() < start + 4:
                        time.sleep(.01)
                    process.send_signal(signal.SIGTERM)
                output, _ = process.communicate(timeout=32)
            elapsed = time.monotonic() - start
            self.assertNotIn("synthetic-private", output)
            self.assertNotIn("synthetic-issuer", output)
            lines = events.read_text().splitlines()
            print(mode, "native" if native else "source", round(elapsed, 3), process.returncode, lines)
            return process.returncode, output, elapsed, lines

    def check_path(self, native):
        rc, _, _, events = self.run_case("skip", native)
        self.assertEqual((rc, events), (0, []))
        rc, text, _, events = self.run_case("transport", native)
        self.assertEqual(rc, 0, text)
        self.assertEqual(events, ["open", "probe 5.0", "probe 5.0", "sdk", "close"])
        self.assertGreaterEqual(float(re.search(r"readable after ([0-9.]+)s", text)[1]), 1)
        for case in ("cancel", "malformed", "bad-close"):
            rc, text, _, events = self.run_case(case, native)
            self.assertNotEqual(rc, 0, text)
            self.assertEqual(events.count("close"), 1)
            self.assertEqual(events[-1], "close")
            self.assertEqual(events.count("sdk"), int(case == "bad-close"))
            if case == "cancel":
                self.assertEqual(rc, 143)
        rc, text, elapsed, events = self.run_case("slow", native)
        self.assertNotEqual(rc, 0, text)
        self.assertIn("within 20s", text)
        self.assertLess(elapsed, 23)
        self.assertGreaterEqual(elapsed, 19.9)
        self.assertEqual(events[0], "open")
        self.assertEqual(events[-1], "close")
        self.assertNotIn("sdk", events)
        self.assertEqual(events.count("close"), 1)
        self.assertLess(float(events[-2].split()[1]), 4)

    def test_source(self):
        self.check_path(False)

    @unittest.skipUnless(BINARY.is_file(), "build studio-build-health for the native checks")
    def test_native(self):
        self.check_path(True)
        rc, text, _, events = self.run_case("broken", True)
        self.assertNotEqual(rc, 0, text)
        self.assertEqual(events, ["open", "broken", "close"])


if __name__ == "__main__":
    unittest.main()
