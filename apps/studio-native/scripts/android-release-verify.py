#!/usr/bin/env python3
"""Verify a Google Play bundle of HP Studio for Android before anyone uploads it.

Checks, each from the artifact itself: bundletool validates it; its manifest has the
store application id, the expected version code, target SDK 36 or higher, no debuggable
flag and only allowed permissions; jarsigner verifies its signature; its signer is the
expected upload certificate (or, for a throwaway CI key, the key in the keystore); and a
universal APK built from it verifies with apksigner (v2) under the same certificate.
Writes a release.json receipt. Passwords come from the environment only.
"""
import argparse
import glob
import hashlib
import json
import os
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

APPLICATION_ID = 'ai.hypeproof.studio.mobile'
MIN_TARGET_SDK = 36  # Google Play: new apps and updates since 2026-08-31
ANDROID = '{http://schemas.android.com/apk/res/android}'
# Declared by the app (INTERNET, RECORD_AUDIO, POST_NOTIFICATIONS) or merged from Firebase
# Messaging and androidx.core. A new permission needs a Data safety review first.
ALLOWED_PERMISSIONS = {
    'android.permission.INTERNET',
    'android.permission.RECORD_AUDIO',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.WAKE_LOCK',
    'com.google.android.c2dm.permission.RECEIVE',
    APPLICATION_ID + '.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION',
}


def run(*cmd, env=None):
    result = subprocess.run(cmd, capture_output=True, text=True, env=env)
    if result.returncode != 0:
        sys.stderr.write(result.stdout[-4000:] + result.stderr[-4000:])
        raise SystemExit(f'FAIL: {Path(cmd[0]).name} {cmd[1] if len(cmd) > 1 else ""} exited {result.returncode}')
    return result.stdout


KEYTOOL_CERT = r'SHA256:\s*([0-9A-F]{2}(?::[0-9A-F]{2}){31})'
APKSIGNER_CERT = r'certificate SHA-256 digest:\s*([0-9a-f]{64})'


def fingerprint(text, pattern=KEYTOOL_CERT):
    found = re.findall(pattern, text)
    values = {f.replace(':', '').upper() for f in found}
    if len(values) != 1:
        raise SystemExit(f'FAIL: expected exactly one SHA-256 certificate, found {sorted(values)}')
    return values.pop()


def verify_bundle_signature(aab, keystore, alias, password):
    # Non-strict verification succeeds even when an unsigned payload was appended.
    # Trust the configured upload key and require every signed entry to match it;
    # strict mode also rejects unsigned entries and invalid signature algorithms.
    env = {**os.environ, 'HPS_STOREPASS': password}
    signed = run('jarsigner', '-J-Duser.language=en', '-J-Duser.country=US',
                 '-verify', '-strict', '-keystore', str(keystore),
                 '-storepass:env', 'HPS_STOREPASS', str(aab), alias, env=env)
    if 'jar verified.' not in signed:
        raise SystemExit('FAIL: jarsigner did not verify the bundle')


def source_commit():
    explicit = os.environ.get('HPS_SOURCE_COMMIT') or os.environ.get('GITHUB_SHA')
    if explicit:
        return explicit
    found = subprocess.run(['git', 'rev-parse', 'HEAD'], capture_output=True, text=True, cwd=Path(__file__).parent)
    return found.stdout.strip() if found.returncode == 0 else None


def apksigner_path():
    home = os.environ.get('ANDROID_HOME') or os.environ.get('ANDROID_SDK_ROOT')
    if not home:
        raise SystemExit('FAIL: ANDROID_HOME is not set; apksigner is needed')
    tools = sorted(glob.glob(os.path.join(home, 'build-tools', '*', 'apksigner')),
                   key=lambda p: [int(x) if x.isdigit() else x for x in re.split(r'[.-]', Path(p).parent.name)])
    if not tools:
        raise SystemExit('FAIL: no apksigner under $ANDROID_HOME/build-tools')
    return tools[-1]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--aab', required=True)
    p.add_argument('--bundletool', required=True)
    p.add_argument('--version-code', type=int, required=True)
    p.add_argument('--keystore', required=True)
    p.add_argument('--cert-sha256', help='expected upload certificate, hex with or without colons')
    p.add_argument('--throwaway-key', action='store_true')
    p.add_argument('--work', required=True)
    p.add_argument('--output', required=True)
    a = p.parse_args()
    aab, work = Path(a.aab), Path(a.work)
    alias, password = os.environ.get('HPS_UPLOAD_KEY_ALIAS'), os.environ.get('HPS_UPLOAD_KEYSTORE_PASSWORD')
    if not alias or not password:
        raise SystemExit('FAIL: HPS_UPLOAD_KEY_ALIAS and HPS_UPLOAD_KEYSTORE_PASSWORD are needed')
    if not a.throwaway_key and not a.cert_sha256:
        raise SystemExit('FAIL: a store bundle needs --cert-sha256 (HPS_UPLOAD_CERT_SHA256)')
    bundletool = ['java', '-jar', a.bundletool]

    run(*bundletool, 'validate', f'--bundle={aab}')
    print('PASS bundletool validate')

    manifest = ET.fromstring(run(*bundletool, 'dump', 'manifest', f'--bundle={aab}'))
    sdk = manifest.find('uses-sdk')
    app = manifest.find('application')
    facts = {
        'application_id': manifest.get('package'),
        'version_code': int(manifest.get(ANDROID + 'versionCode')),
        'version_name': manifest.get(ANDROID + 'versionName'),
        'min_sdk': int(sdk.get(ANDROID + 'minSdkVersion')),
        'target_sdk': int(sdk.get(ANDROID + 'targetSdkVersion')),
        'debuggable': (app.get(ANDROID + 'debuggable') or 'false').lower() == 'true',
        'permissions': sorted(e.get(ANDROID + 'name') for e in manifest.iter('uses-permission')),
    }
    problems = []
    if facts['application_id'] != APPLICATION_ID:
        problems.append(f"application id {facts['application_id']} != {APPLICATION_ID}")
    if facts['version_code'] != a.version_code:
        problems.append(f"versionCode {facts['version_code']} != {a.version_code}")
    if facts['target_sdk'] < MIN_TARGET_SDK:
        problems.append(f"targetSdk {facts['target_sdk']} < {MIN_TARGET_SDK}")
    if facts['debuggable']:
        problems.append('the bundle is debuggable')
    extra = sorted(set(facts['permissions']) - ALLOWED_PERMISSIONS)
    if extra:
        problems.append(f'permissions outside the reviewed list: {extra}')
    if problems:
        raise SystemExit('FAIL manifest: ' + '; '.join(problems))
    print(f"PASS manifest: {facts['application_id']} versionCode {facts['version_code']} ({facts['version_name']}), "
          f"minSdk {facts['min_sdk']}, targetSdk {facts['target_sdk']}, not debuggable, {len(facts['permissions'])} allowed permissions")

    verify_bundle_signature(aab, a.keystore, alias, password)
    bundle_cert = fingerprint(run('keytool', '-printcert', '-jarfile', str(aab)))
    env = {**os.environ, 'HPS_STOREPASS': password}
    key_cert = fingerprint(run('keytool', '-list', '-v', '-keystore', a.keystore, '-alias', alias,
                               '-storepass:env', 'HPS_STOREPASS', env=env))
    expected = (a.cert_sha256 or key_cert).replace(':', '').upper()
    if bundle_cert != expected or key_cert != expected:
        raise SystemExit(f'FAIL: bundle signer {bundle_cert}, keystore {key_cert}, expected {expected}')
    print(f'PASS jarsigner: bundle signed by {bundle_cert}')

    # A universal APK from the bundle, signed with the same key, must verify with apksigner.
    pass_file = work / 'ks-pass'
    pass_file.write_text(password)
    os.chmod(pass_file, 0o600)
    apks = work / 'universal.apks'
    key_pass = os.environ.get('HPS_UPLOAD_KEY_PASSWORD') or password
    key_file = work / 'key-pass'
    key_file.write_text(key_pass)
    os.chmod(key_file, 0o600)
    run(*bundletool, 'build-apks', f'--bundle={aab}', f'--output={apks}', '--mode=universal',
        f'--ks={a.keystore}', f'--ks-key-alias={alias}', f'--ks-pass=file:{pass_file}', f'--key-pass=file:{key_file}')
    with zipfile.ZipFile(apks) as z:
        z.extract('universal.apk', work)
    apk_report = run(apksigner_path(), 'verify', '--verbose', '--print-certs', str(work / 'universal.apk'))
    if 'Verified using v2 scheme (APK Signature Scheme v2): true' not in apk_report:
        raise SystemExit('FAIL: apksigner did not verify the universal APK with v2')
    apk_cert = fingerprint(apk_report, APKSIGNER_CERT)
    if apk_cert != expected:
        raise SystemExit(f'FAIL: universal APK signer {apk_cert} != {expected}')
    print(f'PASS apksigner: universal APK verified (v2) by {apk_cert}')

    digest = hashlib.sha256(aab.read_bytes()).hexdigest()
    receipt = {
        'schema': 'hps-android-release/1',
        'source_commit': source_commit(),
        'aab': aab.name, 'aab_sha256': digest, 'aab_bytes': aab.stat().st_size,
        **facts,
        'signer_sha256': bundle_cert,
        'throwaway_key': a.throwaway_key,
        'checks': ['bundletool validate', 'manifest', 'jarsigner', 'certificate', 'apksigner universal v2'],
    }
    Path(a.output).write_text(json.dumps(receipt, indent=2) + '\n')
    print(f'PASS: {aab.name} sha256 {digest}; receipt {a.output}')


if __name__ == '__main__':
    main()
