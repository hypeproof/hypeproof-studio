#!/usr/bin/env python3
"""Verify protected MAS signing inputs on main without building or uploading an app."""
import base64, hashlib, json, os, plistlib, secrets, shutil, subprocess, tempfile, time
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

os.umask(0o077)
assert os.environ.get("GITHUB_ACTIONS") == "true"
assert os.environ.get("GITHUB_REPOSITORY") == "hypeproof/hypeproof-studio"
assert os.environ.get("GITHUB_REF") == "refs/heads/main"
assert os.environ.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
private = Path(tempfile.mkdtemp(prefix="mas-input-probe-", dir=os.environ["RUNNER_TEMP"]))
keychain = private / "signing.keychain-db"
receipt = {"status": "FAIL", "source": os.environ["GITHUB_SHA"], "run": os.environ["GITHUB_RUN_ID"], "checks": {}, "scope": "Signing input verification only; no app build, signing, upload or runtime acceptance"}
stage = "configuration"

def run(*args, input=None):
    p = subprocess.run(args, input=input, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if p.returncode:
        raise RuntimeError("tool failed during " + stage)
    return p.stdout

def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=")

try:
    names = ["APPLE_DISTRIBUTION_P12", "APPLE_DISTRIBUTION_PASSWORD", "APPLE_MAC_INSTALLER_P12", "APPLE_MAC_INSTALLER_PASSWORD", "APP_STORE_CONNECT_PRIVATE_KEY", "APP_STORE_CONNECT_KEY_ID", "APP_STORE_CONNECT_ISSUER_ID", "APPLE_DEVELOPER_TEAM_ID"]
    assert all(os.environ.get(n) for n in names)
    assert os.environ["APPLE_DEVELOPER_TEAM_ID"] == "RZBNT9ZB67"
    stage = "private keychain import"
    password = secrets.token_hex(32)
    run("security", "create-keychain", "-p", password, str(keychain))
    run("security", "unlock-keychain", "-p", password, str(keychain))
    for prefix in ["APPLE_DISTRIBUTION", "APPLE_MAC_INSTALLER"]:
        p12 = private / (prefix + ".p12")
        p12.write_bytes(base64.b64decode(os.environ[prefix + "_P12"], validate=True))
        run("security", "import", str(p12), "-k", str(keychain), "-P", os.environ[prefix + "_PASSWORD"], "-T", "/usr/bin/codesign", "-T", "/usr/bin/productbuild")
    stage = "Apple intermediate certificate"
    with urlopen("https://www.apple.com/certificateauthority/AppleWWDRCAG3.cer", timeout=30) as response:
        intermediate = response.read()
    ca = private / "wwdr.cer"; ca.write_bytes(intermediate)
    run("security", "import", str(ca), "-k", str(keychain))
    stage = "private key identity check"
    identities = run("security", "find-identity", "-v", str(keychain)).decode()
    for kind, sha in [("distribution", "358054ED34CDCAC72D9D07ED513E26AC449F70CC"), ("installer", "BC3D6D397EC1536B420EE1D001EE8F88A99754E5")]:
        assert sha in identities
        receipt["checks"][kind + "_private_key_identity"] = True
    stage = "ASC profile GET"
    key = private / "asc.p8"
    key.write_text(os.environ["APP_STORE_CONNECT_PRIVATE_KEY"])
    now = int(time.time())
    header = b64(json.dumps({"alg": "ES256", "kid": os.environ["APP_STORE_CONNECT_KEY_ID"], "typ": "JWT"}).encode())
    payload = b64(json.dumps({"iss": os.environ["APP_STORE_CONNECT_ISSUER_ID"], "iat": now, "exp": now + 300, "aud": "appstoreconnect-v1"}).encode())
    unsigned = header + b"." + payload
    der = run("openssl", "dgst", "-sha256", "-sign", str(key), input=unsigned)
    # ES256 OpenSSL output is a short ASN.1 SEQUENCE of two INTEGERs.
    assert der[0] == 0x30 and der[1] < 128 and der[2] == 2
    rlen = der[3]; r = der[4:4+rlen]
    offset = 4 + rlen
    assert der[offset] == 2
    slen = der[offset+1]; s = der[offset+2:offset+2+slen]
    raw = int.from_bytes(r, "big").to_bytes(32, "big") + int.from_bytes(s, "big").to_bytes(32, "big")
    token = (unsigned + b"." + b64(raw)).decode()
    request = Request("https://api.appstoreconnect.apple.com/v1/profiles/LK82D7U3G4", headers={"Authorization": "Bearer " + token})
    with urlopen(request, timeout=30) as response:
        data = json.load(response)["data"]
    assert data["id"] == "LK82D7U3G4"
    a = data["attributes"]
    assert a["profileState"] == "ACTIVE" and a["profileType"] == "MAC_APP_STORE"
    blob = base64.b64decode(a["profileContent"], validate=True)
    assert hashlib.sha256(blob).hexdigest() == "3c2015b6b044cc53f9388ccc9bd204fb5f0694f8567ef4e42984536fa7bef783"
    profile = private / "desktop.provisionprofile"; profile.write_bytes(blob)
    stage = "profile validation"
    decoded = plistlib.loads(run("security", "cms", "-D", "-i", str(profile)))
    assert decoded["Entitlements"]["com.apple.application-identifier"] == "RZBNT9ZB67.ai.hypeproof.studio"
    assert decoded["TeamIdentifier"] == ["RZBNT9ZB67"]
    assert not decoded.get("ProvisionedDevices") and not decoded.get("ProvisionsAllDevices")
    assert decoded["ExpirationDate"].replace(tzinfo=timezone.utc) > datetime.now(timezone.utc)
    assert any(hashlib.sha1(c).hexdigest().upper() == "358054ED34CDCAC72D9D07ED513E26AC449F70CC" for c in decoded["DeveloperCertificates"])
    receipt["checks"].update({"profile_api_access": True, "profile_hash": True, "profile_team_bundle_kind_expiry": True, "profile_certificate_binding": True})
    receipt["status"] = "PASS"
except Exception:
    receipt["failed_stage"] = stage
finally:
    deleted = subprocess.run(["security", "delete-keychain", str(keychain)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    receipt["cleanup"] = {"keychain_absent": not keychain.exists()}
    shutil.rmtree(private)
    receipt["cleanup"]["private_directory_absent"] = not private.exists()
    if not all(receipt["cleanup"].values()): receipt["status"] = "FAIL"
    (Path(os.environ["RUNNER_TEMP"]) / "mas-input-probe.json").write_text(json.dumps(receipt, indent=2) + "\n")
print(json.dumps(receipt))
raise SystemExit(0 if receipt["status"] == "PASS" else 1)
