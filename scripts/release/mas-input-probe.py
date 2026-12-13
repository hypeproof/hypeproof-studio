#!/usr/bin/env python3
"""Verify protected MAS signing inputs on main without building or uploading an app."""
import json, os, shutil, subprocess, sys, tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mas_inputs

os.umask(0o077)
mas_inputs.require_main_dispatch()
private = Path(tempfile.mkdtemp(prefix="mas-input-probe-", dir=os.environ["RUNNER_TEMP"]))
keychain = private / "signing.keychain-db"
receipt = {"status": "FAIL", "source": os.environ["GITHUB_SHA"], "run": os.environ["GITHUB_RUN_ID"], "checks": {}, "scope": "Signing input verification only; no app build, signing, upload or runtime acceptance"}
stage = ["configuration"]

try:
    mas_inputs.load(private, keychain, receipt["checks"], lambda name: stage.__setitem__(0, name))
    receipt["status"] = "PASS"
except Exception:
    receipt["failed_stage"] = stage[0]
finally:
    deleted = subprocess.run(["security", "delete-keychain", str(keychain)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    receipt["cleanup"] = {"keychain_absent": not keychain.exists()}
    shutil.rmtree(private)
    receipt["cleanup"]["private_directory_absent"] = not private.exists()
    if not all(receipt["cleanup"].values()): receipt["status"] = "FAIL"
    (Path(os.environ["RUNNER_TEMP"]) / "mas-input-probe.json").write_text(json.dumps(receipt, indent=2) + "\n")
print(json.dumps(receipt))
raise SystemExit(0 if receipt["status"] == "PASS" else 1)
