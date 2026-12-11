#!/usr/bin/env python3
"""Encrypt capture evidence and clean this job's recorded app bundles."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile

root = Path(os.environ['GITHUB_WORKSPACE'])
temporary = Path(os.environ['RUNNER_TEMP'])
private = temporary / 'store-media-private'
public = temporary / 'store-media-sealed'
public.mkdir(exist_ok=True)
owner_file = temporary / 'store-media-owner.json'
lsregister = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'
cleanup = []
if owner_file.exists():
    owner = json.loads(owner_file.read_text())
    assert owner['run_id'] == os.environ['GITHUB_RUN_ID']
    for raw in owner['apps']:
        app = Path(raw)
        assert app.parent == Path(os.environ['HPS_MEDIA_DERIVED']) / 'Build/Products/Debug-iphonesimulator'
        assert app.name in ['HPStudio.app', 'HPStudioUITests-Runner.app']
        processes = subprocess.check_output(['ps', '-axo', 'comm='], text=True)
        running = str(app) in processes
        row = {'app': raw, 'running': running, 'absent': not app.exists()}
        if app.exists() and not running:
            result = subprocess.run([lsregister, '-u', raw], capture_output=True, text=True)
            dump = subprocess.run([lsregister, '-dump'], capture_output=True, text=True, check=True)
            unregistered = raw not in dump.stdout
            row.update(unregister_exit=result.returncode, registered_after=not unregistered)
            if unregistered and (result.returncode == 0 or '-10814' in result.stdout + result.stderr):
                shutil.rmtree(app)
            row['absent'] = not app.exists()
        cleanup.append(row)
public.joinpath('cleanup.json').write_text(json.dumps(cleanup, indent=2) + '\n')
archive = temporary / 'store-media-private.tar'
try:
    if private.exists():
        assert not list(private.rglob('private*')), 'Raw XCTest data was not cleaned'
        with tarfile.open(archive, 'w') as output:
            output.add(private, arcname='media')
        subprocess.run(['openssl', 'cms', '-encrypt', '-aes256', '-binary', '-outform', 'DER',
                        '-in', str(archive), '-out', str(public / 'capture.cms'),
                        str(root / 'apps/studio-native/scripts/media-recipient.pem')], check=True)
finally:
    archive.unlink(missing_ok=True)
    if private.exists():
        shutil.rmtree(private)
if any(not row['absent'] for row in cleanup):
    raise SystemExit('Owned app cleanup pending; see cleanup.json')
