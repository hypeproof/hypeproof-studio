#!/usr/bin/env python3
"""CI only: sign a prepared MAS app, have Apple validate the package and, if asked, upload it.

Runs from main in the apple-native-preview environment (studio-mas-build.yml). The app comes
from mas-prepare.py and has passed the ad-hoc sandbox launch. An accepted upload is not App
Review submission: processing, TestFlight acceptance and submission are later, separate steps.
"""
import argparse, hashlib, json, os, re, shutil, subprocess, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import mas_inputs

SCHEMA = "hps-macos-mas-store-lane/v1"
PACKAGE = "HypeProof-Studio-mas-arm64.pkg"
# altool's own summary line for each action ("VERIFY SUCCEEDED with no errors, 65 warnings").
BANNER = {"--validate-app": "VERIFY", "--upload-app": "UPLOAD"}
DELIVERY = re.compile(r"^\s*Delivery UUID:\s*([0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12})\s*$", re.M)


def verdict(action, returncode, text):
    """Apple's answer: (accepted, delivery UUID or None).

    altool has exited 0 after printing a rejection, so the exit code alone is not enough; its summary banner is Apple's
    own verdict ("VERIFY FAILED with 1 error" for 90255). A stray ERROR line is not: in studio-mas-build 49998390680
    the uploader printed "ERROR: ... Failed to create URL for 'CDUploaderStateInfoResumeFilePath'" next to
    "UPLOAD SUCCEEDED" and a Delivery UUID, Apple had the build, and the old "no ERROR anywhere" rule called it a
    refusal. Accepted means exit 0, the action's SUCCEEDED banner and no FAILED banner for either action (G1 g203: a
    VERIFY FAILED next to UPLOAD SUCCEEDED is a refusal); an upload also needs the Delivery UUID, which the receipt
    records.
    """
    word = BANNER[action]
    succeeded = re.search(rf"^\s*{word} SUCCEEDED\b", text, re.M)
    failed = re.search(rf"^\s*(?:{'|'.join(BANNER.values())}) FAILED\b", text, re.M)
    delivery = DELIVERY.search(text)
    accepted = returncode == 0 and bool(succeeded) and not failed
    if action == "--upload-app":
        accepted = accepted and bool(delivery)
    return accepted, delivery[1].lower() if delivery else None


def altool(action, package, private, log):
    key = private / f"AuthKey_{os.environ['APP_STORE_CONNECT_KEY_ID']}.p8"
    key.write_text(os.environ["APP_STORE_CONNECT_PRIVATE_KEY"])
    with log.open("wb") as out:
        result = subprocess.run(
            ["xcrun", "altool", action, "--type", "macos", "--file", str(package),
             "--apiKey", os.environ["APP_STORE_CONNECT_KEY_ID"],
             "--apiIssuer", os.environ["APP_STORE_CONNECT_ISSUER_ID"]],
            env={**os.environ, "API_PRIVATE_KEYS_DIR": str(private)}, stdout=out, stderr=subprocess.STDOUT,
            timeout=2400)
    text = log.read_text(errors="replace")
    print(text)
    return verdict(action, result.returncode, text)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--app", required=True)
    parser.add_argument("--prepare-receipt", required=True)
    parser.add_argument("--output", required=True, help="new directory for the package, logs and receipts")
    parser.add_argument("--upload", action="store_true")
    args = parser.parse_args()
    mas_inputs.require_main_dispatch()
    os.umask(0o077)
    output = Path(args.output).resolve()
    output.mkdir(parents=True)
    prepared = json.loads(Path(args.prepare_receipt).read_text())
    private = Path(tempfile.mkdtemp(prefix="mas-store-", dir=os.environ["RUNNER_TEMP"]))
    keychain = private / "signing.keychain-db"
    receipt = {"schema": SCHEMA, "status": "FAIL", "workflow_sha": os.environ["GITHUB_SHA"],
               "run": os.environ["GITHUB_RUN_ID"], "attempt": os.environ["GITHUB_RUN_ATTEMPT"],
               "source_sha": prepared["source_sha"], "version": prepared["version"],
               "build_number": prepared["build_number"], "inputs": {},
               "signed": False, "validated": False, "uploaded": False,
               "scope": "Apple package validation and upload only; not processing, installed runtime or App Review"}
    stage = ["configuration"]
    try:
        profile = mas_inputs.load(private, keychain, receipt["inputs"], lambda name: stage.__setitem__(0, name))
        stage[0] = "signing"
        subprocess.run([sys.executable, str(HERE / "macos-sign-mas.py"), "release", "--app", args.app,
                        "--source-sha", prepared["source_sha"], "--identity", mas_inputs.DISTRIBUTION_SHA1,
                        "--installer-identity", mas_inputs.INSTALLER_SHA1, "--team-id", mas_inputs.TEAM,
                        "--keychain", str(keychain), "--profile", str(profile),
                        "--output", str(output), "--evidence", str(private / "evidence")], check=True)
        package = output / PACKAGE
        receipt["signed"] = True
        receipt["package"] = {"name": PACKAGE, "bytes": package.stat().st_size,
                              "sha256": hashlib.sha256(package.read_bytes()).hexdigest()}
        stage[0] = "Apple validation"
        receipt["validated"], _ = altool("--validate-app", package, private, output / "validation.log")
        if not receipt["validated"]:
            raise RuntimeError("Apple rejected the package; see validation.log")
        if args.upload:
            stage[0] = "Apple upload"
            receipt["uploaded"], receipt["delivery_uuid"] = altool("--upload-app", package, private,
                                                                    output / "upload.log")
            if not receipt["uploaded"]:
                raise RuntimeError("Apple refused the upload; see upload.log")
        receipt["status"] = "PASS"
    except Exception as error:
        receipt["failed_stage"] = stage[0]
        # Input-loading errors carry no tool output by design; other messages name the log to read.
        print(f"mas-store-lane: {stage[0]}: {type(error).__name__}", file=sys.stderr)
    finally:
        subprocess.run(["security", "delete-keychain", str(keychain)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        shutil.rmtree(private, ignore_errors=True)
        receipt["cleanup"] = {"keychain_absent": not keychain.exists(), "private_directory_absent": not private.exists()}
        if not all(receipt["cleanup"].values()):
            receipt["status"] = "FAIL"
        (output / "mas-store-lane.json").write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps(receipt))
    return 0 if receipt["status"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
