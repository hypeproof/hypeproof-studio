"""Protected Mac App Store signing inputs for CI jobs in the apple-native-preview environment.

Shared by mas-input-probe.py (checks the inputs only) and mas-store-lane.py (signs with them).
Everything it writes stays in the caller's private directory, which the caller removes.
"""
import base64, hashlib, json, os, plistlib, secrets, subprocess, time
from datetime import datetime, timezone
from urllib.request import Request, urlopen

TEAM = "RZBNT9ZB67"
BUNDLE_ID = "ai.hypeproof.studio"
DISTRIBUTION_SHA1 = "358054ED34CDCAC72D9D07ED513E26AC449F70CC"
INSTALLER_SHA1 = "BC3D6D397EC1536B420EE1D001EE8F88A99754E5"
PROFILE_ID = "LK82D7U3G4"
PROFILE_SHA256 = "3c2015b6b044cc53f9388ccc9bd204fb5f0694f8567ef4e42984536fa7bef783"
NAMES = ["APPLE_DISTRIBUTION_P12", "APPLE_DISTRIBUTION_PASSWORD", "APPLE_MAC_INSTALLER_P12",
         "APPLE_MAC_INSTALLER_PASSWORD", "APP_STORE_CONNECT_PRIVATE_KEY", "APP_STORE_CONNECT_KEY_ID",
         "APP_STORE_CONNECT_ISSUER_ID", "APPLE_DEVELOPER_TEAM_ID"]


def require_main_dispatch():
    assert os.environ.get("GITHUB_ACTIONS") == "true"
    assert os.environ.get("GITHUB_REPOSITORY") == "hypeproof/hypeproof-studio"
    assert os.environ.get("GITHUB_REF") == "refs/heads/main"
    assert os.environ.get("GITHUB_EVENT_NAME") == "workflow_dispatch"


def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=")


def asc_token(private, run):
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
    return (unsigned + b"." + b64(raw)).decode()


def load(private, keychain, checks, stage):
    """Import both identities and fetch the pinned profile. Returns the profile path.

    `stage(name)` names the current step for the caller's failure receipt; tool output is
    never included because it can hold private material.
    """
    def run(*args, input=None):
        p = subprocess.run(args, input=input, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if p.returncode:
            raise RuntimeError("tool failed while loading MAS signing inputs")
        return p.stdout

    assert all(os.environ.get(n) for n in NAMES)
    assert os.environ["APPLE_DEVELOPER_TEAM_ID"] == TEAM
    stage("private keychain import")
    password = secrets.token_hex(32)
    run("security", "create-keychain", "-p", password, str(keychain))
    run("security", "set-keychain-settings", "-lut", "3600", str(keychain))
    run("security", "unlock-keychain", "-p", password, str(keychain))
    for prefix in ["APPLE_DISTRIBUTION", "APPLE_MAC_INSTALLER"]:
        p12 = private / (prefix + ".p12")
        p12.write_bytes(base64.b64decode(os.environ[prefix + "_P12"], validate=True))
        run("security", "import", str(p12), "-k", str(keychain), "-P", os.environ[prefix + "_PASSWORD"], "-T", "/usr/bin/codesign", "-T", "/usr/bin/productbuild")
    stage("Apple intermediate certificate")
    with urlopen("https://www.apple.com/certificateauthority/AppleWWDRCAG3.cer", timeout=30) as response:
        intermediate = response.read()
    ca = private / "wwdr.cer"; ca.write_bytes(intermediate)
    run("security", "import", str(ca), "-k", str(keychain))
    # Lets codesign and productbuild use the keys without a prompt on the runner.
    run("security", "set-key-partition-list", "-S", "apple-tool:,apple:", "-s", "-k", password, str(keychain))
    stage("private key identity check")
    identities = run("security", "find-identity", "-v", str(keychain)).decode()
    for kind, sha in [("distribution", DISTRIBUTION_SHA1), ("installer", INSTALLER_SHA1)]:
        assert sha in identities
        checks[kind + "_private_key_identity"] = True
    stage("ASC profile GET")
    request = Request("https://api.appstoreconnect.apple.com/v1/profiles/" + PROFILE_ID, headers={"Authorization": "Bearer " + asc_token(private, run)})
    with urlopen(request, timeout=30) as response:
        data = json.load(response)["data"]
    assert data["id"] == PROFILE_ID
    a = data["attributes"]
    assert a["profileState"] == "ACTIVE" and a["profileType"] == "MAC_APP_STORE"
    blob = base64.b64decode(a["profileContent"], validate=True)
    assert hashlib.sha256(blob).hexdigest() == PROFILE_SHA256
    profile = private / "desktop.provisionprofile"; profile.write_bytes(blob)
    stage("profile validation")
    decoded = plistlib.loads(run("security", "cms", "-D", "-i", str(profile)))
    assert decoded["Entitlements"]["com.apple.application-identifier"] == f"{TEAM}.{BUNDLE_ID}"
    assert decoded["TeamIdentifier"] == [TEAM]
    assert not decoded.get("ProvisionedDevices") and not decoded.get("ProvisionsAllDevices")
    assert decoded["ExpirationDate"].replace(tzinfo=timezone.utc) > datetime.now(timezone.utc)
    assert any(hashlib.sha1(c).hexdigest().upper() == DISTRIBUTION_SHA1 for c in decoded["DeveloperCertificates"])
    checks.update({"profile_api_access": True, "profile_hash": True, "profile_team_bundle_kind_expiry": True, "profile_certificate_binding": True})
    return profile
