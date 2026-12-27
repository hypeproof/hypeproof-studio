#!/usr/bin/env python3
"""Upload a verified Android App Bundle to a Google Play track through the Android Publisher API.

App-agnostic on purpose: the package name, track, bundle and credentials are all inputs, so any
app with a Play Console record and a service account invited in Play Console can use it (Foundry
customer apps included). Standard library plus the `openssl` command only; no Google client library.

Two ways to authenticate:
- keyless (preferred): an OAuth access token for the service account in an environment variable,
  e.g. from google-github-actions/auth with Workload Identity Federation and the
  androidpublisher scope: --access-token-env PLAY_ACCESS_TOKEN
- a service account JSON key file: --credentials service-account.json

    play-upload.py --package ai.hypeproof.studio.mobile --track internal --aab app.aab \
        --access-token-env PLAY_ACCESS_TOKEN [--release-name NAME] \
        [--release-notes-file notes.txt --release-notes-language ko-KR] [--validate-only]

Steps, each one call: token (JSON key only), edits.insert, edits.bundles.upload, edits.tracks.update,
edits.commit (edits.validate + edits.delete with --validate-only). At most 6 API calls per run,
a declared cap. On any failure the open edit is deleted, so nothing half-done reaches Play.

Production tracks, including form-factor names such as wear:production, are refused unless
--allow-production is given: promotion is a deliberate step, not part of the automatic upload.
"""
import argparse
import base64
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

SCOPE = 'https://www.googleapis.com/auth/androidpublisher'
API = 'https://androidpublisher.googleapis.com'
MAX_CALLS = 6
TRACKS_WITHOUT_FLAG = {'internal', 'alpha', 'beta'}


class Client:
    def __init__(self, api, token_uri):
        self.api, self.token_uri, self.calls, self.token = api.rstrip('/'), token_uri, 0, None

    def request(self, method, url, body=None, content_type='application/json', timeout=120):
        self.calls += 1
        if self.calls > MAX_CALLS:
            raise SystemExit(f'FAIL: more than {MAX_CALLS} API calls; refusing to continue')
        data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
        req = urllib.request.Request(url, data=data, method=method)
        if data is not None:
            req.add_header('Content-Type', content_type)
        if self.token:
            req.add_header('Authorization', 'Bearer ' + self.token)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as reply:
                raw = reply.read()
        except urllib.error.HTTPError as error:
            detail = error.read().decode('utf-8', 'replace')[:2000]
            raise RuntimeError(f'{method} {url.split("?")[0]} -> HTTP {error.code}: {detail}') from None
        return json.loads(raw) if raw else {}

    def authenticate(self, account):
        now = int(time.time())
        header = {'alg': 'RS256', 'typ': 'JWT'}
        claims = {'iss': account['client_email'], 'scope': SCOPE, 'aud': self.token_uri, 'iat': now, 'exp': now + 3600}
        signing_input = b64(json.dumps(header).encode()) + '.' + b64(json.dumps(claims).encode())
        with tempfile.TemporaryDirectory() as scratch:
            key = Path(scratch) / 'key.pem'
            key.touch(mode=0o600)
            key.write_text(account['private_key'])
            signed = subprocess.run(['openssl', 'dgst', '-sha256', '-sign', str(key)], input=signing_input.encode(),
                                    capture_output=True, check=True).stdout
        assertion = signing_input + '.' + b64(signed)
        form = urllib.parse.urlencode({'grant_type': 'urn:ietf:params:oauth:grant-type:jwt-bearer', 'assertion': assertion}).encode()
        reply = self.request('POST', self.token_uri, form, 'application/x-www-form-urlencoded')
        if not reply.get('access_token'):
            raise RuntimeError('token endpoint returned no access_token')
        self.token = reply['access_token']


def b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b'=').decode()


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--package', required=True, help='application id, e.g. ai.hypeproof.studio.mobile')
    p.add_argument('--track', required=True, help='internal, alpha, beta or a custom closed track')
    p.add_argument('--aab', required=True)
    auth = p.add_mutually_exclusive_group(required=True)
    auth.add_argument('--access-token-env', help='environment variable holding an androidpublisher access token (keyless)')
    auth.add_argument('--credentials', help='service account JSON key file')
    p.add_argument('--release-name')
    p.add_argument('--release-notes-file')
    p.add_argument('--release-notes-language', default='ko-KR')
    p.add_argument('--status', default='completed', choices=['completed', 'draft'],
                   help='draft is required while the app itself is still a draft in Play Console')
    p.add_argument('--allow-production', action='store_true')
    p.add_argument('--validate-only', action='store_true', help='upload and validate, then discard the edit')
    p.add_argument('--receipt', help='write a JSON receipt here')
    p.add_argument('--api', default=os.environ.get('PLAY_UPLOAD_API', API), help=argparse.SUPPRESS)
    a = p.parse_args()

    # Form-factor tracks use "<prefix>:<track>". Classify the track before reading
    # credentials or creating an edit, including prefixes introduced in the future.
    track_name = a.track.rsplit(':', 1)[-1]
    if track_name == 'production' and not a.allow_production:
        raise SystemExit('FAIL: production is a deliberate promotion; pass --allow-production to upload there')
    if a.track not in TRACKS_WITHOUT_FLAG and track_name != 'production':
        print(f'note: custom track {a.track!r}', file=sys.stderr)
    aab = Path(a.aab)
    digest = hashlib.sha256(aab.read_bytes()).hexdigest()
    if a.access_token_env:
        client = Client(a.api, None)
        client.token = os.environ.get(a.access_token_env, '')
        if not client.token:
            raise SystemExit(f'FAIL: {a.access_token_env} is empty')
    else:
        account = json.loads(Path(a.credentials).read_text())
        for field in ('client_email', 'private_key', 'token_uri'):
            if not account.get(field):
                raise SystemExit(f'FAIL: the service account key has no {field}')
        client = Client(a.api, os.environ.get('PLAY_UPLOAD_TOKEN_URI', account['token_uri']))
        client.authenticate(account)
    base = f'{client.api}/androidpublisher/v3/applications/{urllib.parse.quote(a.package)}/edits'
    edit = client.request('POST', base, {})['id']
    committed = False
    try:
        bundle = client.request('POST', f'{client.api}/upload/androidpublisher/v3/applications/{urllib.parse.quote(a.package)}/edits/{edit}/bundles?uploadType=media',
                                aab.read_bytes(), 'application/octet-stream', timeout=600)
        if bundle.get('sha256') and bundle['sha256'].lower() != digest:
            raise RuntimeError(f"Play received sha256 {bundle['sha256']}, local {digest}")
        code = int(bundle['versionCode'])
        release = {'versionCodes': [str(code)], 'status': a.status}
        if a.release_name:
            release['name'] = a.release_name
        if a.release_notes_file:
            release['releaseNotes'] = [{'language': a.release_notes_language, 'text': Path(a.release_notes_file).read_text()[:500]}]
        client.request('PUT', f'{base}/{edit}/tracks/{urllib.parse.quote(a.track)}', {'track': a.track, 'releases': [release]})
        if a.validate_only:
            client.request('POST', f'{base}/{edit}:validate')
        else:
            client.request('POST', f'{base}/{edit}:commit')
            committed = True
    finally:
        if not committed:
            try:
                client.request('DELETE', f'{base}/{edit}')
            except Exception as error:  # the edit expires on its own; report and keep the first error
                print(f'warning: could not delete edit {edit}: {error}', file=sys.stderr)
    outcome = 'validated (discarded)' if a.validate_only else 'committed'
    receipt = {'schema': 'hps-play-upload/1', 'package': a.package, 'track': a.track, 'version_code': code,
               'status': a.status, 'aab_sha256': digest, 'outcome': outcome, 'api_calls': client.calls}
    if a.receipt:
        Path(a.receipt).write_text(json.dumps(receipt, indent=2) + '\n')
    print(f'PASS: {a.package} versionCode {code} -> {a.track} ({a.status}), {outcome}')


if __name__ == '__main__':
    try:
        main()
    except RuntimeError as error:
        raise SystemExit(f'FAIL: {error}')
