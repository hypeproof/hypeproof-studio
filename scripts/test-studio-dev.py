import importlib.util
import io
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import call, patch

spec = importlib.util.spec_from_file_location('studio_dev', Path(__file__).with_name('studio-dev.py'))
dev = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dev)

class DevLauncherTests(unittest.TestCase):
    def init_repo(self, repo):
        for args in [('init', '-q'), ('config', 'user.name', 'Launcher Test'), ('config', 'user.email', 'launcher@example.invalid'), ('add', '.'), ('commit', '-qm', 'fixture')]:
            subprocess.run(['git', *args], cwd=repo, check=True, capture_output=True)

    def test_local_setup_preserves_active_session_and_validates_before_saving(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)/'repo'; state = Path(tmp)/'state'; state.mkdir()
            (state/'service.dev.vars').write_text('HPS_ADMIN_PASSWORD=synthetic-password', encoding='utf-8')
            calls = []
            def fetch(req, timeout):
                calls.append((req.method, req.full_url.removeprefix('http://127.0.0.1:8787')))
                bodies = {
                    '/v1/health': {'service':'hypeproof-studio-api','env':'dev'},
                    '/admin/cohorts/homepage-practice': {'session':{'profile_id':'homepage-practice-s1','ends_at':'2099-01-01T00:00:00Z'}},
                    '/admin/tokens/issue': {'token':'synthetic-participant'},
                }
                return io.BytesIO(json.dumps(bodies.get(calls[-1][1], {})).encode())
            with patch.dict(os.environ, {}, clear=True), patch.object(dev,'urlopen',side_effect=fetch), patch('builtins.print'):
                dev.setup_local_participant(repo, state)
            self.assertNotIn(('POST','/admin/cohorts/homepage-practice/session'), calls)
            self.assertIn(('POST','/admin/cohorts/homepage-practice/roster/append'), calls)
            self.assertEqual(calls[-1], ('GET','/v1/profile'))
            self.assertEqual((state/'local-participant-token.txt').read_text(), 'synthetic-participant')

    def test_windows_prepare_replaces_only_copy_and_records_its_actual_bundle(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); repo = root/'repo'; base = root/'installed'; state = root/'state'; state.mkdir()
            source = repo/'extensions/hypeproof-chat'; source.mkdir(parents=True)
            (source/'package.json').write_text('{"name":"hypeproof-chat"}', encoding='utf-8')
            (source/'media').mkdir()
            (source/'media/hypeproof-theme.json').write_text('{"colors":{"sash.hoverBorder":"#D5F279"}}', encoding='utf-8')
            payload = base/'resources/app'; shipped = payload/'extensions/hypeproof-chat'
            (shipped/'dist').mkdir(parents=True); (shipped/'webview-ui/dist').mkdir(parents=True)
            (payload/'product.json').write_text('{"nameShort":"HypeProof Studio"}', encoding='utf-8')
            (shipped/'package.json').write_text('{"name":"hypeproof-chat"}', encoding='utf-8')
            (shipped/'dist/extension.js').write_text('official', encoding='utf-8')
            (base/'HypeProof Studio.exe').write_bytes(b'signed shell')
            original = dev.file_manifest(base)
            self.init_repo(repo)
            def build(repo, stage):
                (stage/'webview').mkdir(parents=True, exist_ok=True)
                (stage/'extension.js').write_text('current local source', encoding='utf-8')
                (stage/'webview/index.html').write_text('current webview', encoding='utf-8')
                return {}
            with patch.object(dev, 'build', side_effect=build), patch.object(dev, 'app_running', return_value=False), patch('builtins.print'):
                app = dev.prepare(repo, base, state, 'local')
            self.assertEqual((app/'resources/app/extensions/hypeproof-chat/media/hypeproof-theme.json').read_text(), (source/'media/hypeproof-theme.json').read_text())
            receipt = json.loads((state/'receipt.json').read_text(encoding='utf-8'))
            self.assertEqual(receipt['extension_sha256'], dev.sha(app/'resources/app/extensions/hypeproof-chat/dist/extension.js'))
            self.assertEqual(dev.file_manifest(base), original)
            self.assertEqual(json.loads((app/'resources/app/product.json').read_text())['nameShort'], 'HypeProof Studio Dev')
            self.assertFalse(receipt['source_dirty'])
            self.assertEqual(receipt['source_binding'], dev.source_snapshot(repo))
            self.assertEqual(receipt['source_sha'], receipt['source_binding']['sha'])
            # Stable edits remain usable for development; they cannot masquerade as clean acceptance.
            (source/'package.json').write_text('{"name":"hypeproof-chat","private":true}', encoding='utf-8')
            with patch.object(dev, 'build', side_effect=build), patch.object(dev, 'app_running', return_value=False), patch('builtins.print'):
                dev.prepare(repo, base, state, 'local')
            dirty_receipt = json.loads((state/'receipt.json').read_text())
            self.assertTrue(dirty_receipt['source_dirty'])
            self.assertEqual(dirty_receipt['source_binding'], dev.source_snapshot(repo))
            self.assertEqual(dev.file_manifest(base), original)
            # A source change during packaging must leave the previous app and receipt in place.
            previous_app = dev.file_manifest(app)
            previous_receipt = (state/'receipt.json').read_bytes()
            configure = dev.configure_copy
            def mutate_during_copy(candidate, identifier, **kwargs):
                configure(candidate, identifier, **kwargs)
                (source/'package.json').write_text('{"name":"hypeproof-chat","private":false}', encoding='utf-8')
            with patch.object(dev, 'build', side_effect=build), patch.object(dev, 'app_running', return_value=False), patch.object(dev, 'configure_copy', side_effect=mutate_during_copy), patch('builtins.print'):
                with self.assertRaisesRegex(RuntimeError, 'Source changed during preparation'):
                    dev.prepare(repo, base, state, 'local')
            self.assertEqual(dev.file_manifest(app), previous_app)
            self.assertEqual((state/'receipt.json').read_bytes(), previous_receipt)

    def test_source_changes_during_build_abort_before_copy_or_receipt(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); repo = root/'repo'; source = repo/'extensions/hypeproof-chat/src/input.ts'
            source.parent.mkdir(parents=True); source.write_text('initial')
            self.init_repo(repo)
            state = root/'state'; state.mkdir()
            def mutate(_repo, _stage):
                source.write_text('changed while building')
                return {}
            with patch.object(dev, 'app_running', return_value=False), patch.object(dev, 'build', side_effect=mutate), patch.object(dev.shutil, 'copytree') as copy:
                with self.assertRaisesRegex(RuntimeError, 'Source changed during preparation'):
                    dev.prepare(repo, root/'installed', state, 'local')
            copy.assert_not_called()
            self.assertFalse((state/'receipt.json').exists())
            self.assertFalse((state/'HypeProof Studio Dev').exists())

    def test_snapshot_tracks_dirty_bytes_untracked_source_and_git_commit(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp); source = repo/'extensions/hypeproof-chat/src/한글.ts'
            source.parent.mkdir(parents=True); source.write_text('initial', encoding='utf-8')
            self.init_repo(repo)
            clean = dev.source_snapshot(repo)
            source.write_text('dirty one', encoding='utf-8'); first = dev.source_snapshot(repo)
            source.write_text('dirty two', encoding='utf-8'); second = dev.source_snapshot(repo)
            self.assertTrue(first['dirty']); self.assertTrue(second['dirty'])
            self.assertEqual(first['status_sha256'], second['status_sha256'])
            self.assertNotEqual(first['inputs_sha256'], second['inputs_sha256'])
            (source.parent/'new.ts').write_text('new input')
            self.assertEqual(dev.source_snapshot(repo)['file_count'], clean['file_count']+1)
            with self.assertRaisesRegex(RuntimeError, 'Source changed'):
                dev.require_same_source(repo, first)
            subprocess.run(['git', 'add', '.'], cwd=repo, check=True, capture_output=True)
            subprocess.run(['git', 'commit', '-qm', 'new source'], cwd=repo, check=True, capture_output=True)
            with self.assertRaisesRegex(RuntimeError, 'Source changed'):
                dev.require_same_source(repo, clean)

    def test_only_fully_bundled_new_dependencies_can_use_an_older_shell(self):
        source = {'dependencies': {'new-js': '1'}}
        meta = {'inputs': {'node_modules/new-js/index.js': {}}, 'outputs': {'extension.js': {'imports': [{'path': 'vscode', 'external': True}]}}}
        dev.check_runtime_dependencies(source, {}, meta)
        with self.assertRaisesRegex(RuntimeError, 'Unbundled runtime dependency'):
            dev.check_runtime_dependencies(source, {}, {})
        meta['outputs']['extension.js']['imports'].append({'path': 'new-js/native', 'external': True})
        with self.assertRaisesRegex(RuntimeError, 'Unbundled runtime dependency'):
            dev.check_runtime_dependencies(source, {}, meta)

    def test_prepared_sdk_replaces_stale_vendor_only_in_owned_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); repo = root/'repo'; base = root/'installed'; state = root/'state'; state.mkdir()
            source = repo/'extensions/hypeproof-chat'; source.mkdir(parents=True)
            (source/'package.json').write_text(json.dumps({'dependencies': {'@anthropic-ai/claude-agent-sdk':'1.2.3'}}))
            payload = base/'resources/app'; shipped = payload/'extensions/hypeproof-chat'
            (shipped/'dist/vendor').mkdir(parents=True); (shipped/'webview-ui/dist').mkdir(parents=True)
            (shipped/'dist/vendor/stale.js').write_text('old SDK')
            (shipped/'dist/extension.js').write_text('old extension')
            (shipped/'package.json').write_text(json.dumps({'dependencies': {'@anthropic-ai/claude-agent-sdk':'0.0.1'}}))
            (payload/'product.json').write_text('{}'); (base/'HypeProof Studio.exe').write_bytes(b'owned fixture shell')
            self.init_repo(repo); before = dev.file_manifest(base)
            staged = {'schema':'hps-dev-sdk-vendor/1','packages':{'@anthropic-ai/claude-agent-sdk':'1.2.3'},'sha256':'recorded-by-vendor-tool','file_count':1}
            def build(_repo, stage):
                (stage/'webview').mkdir(parents=True); (stage/'vendor').mkdir()
                (stage/'extension.js').write_text('new extension'); (stage/'webview/index.html').write_text('new webview')
                (stage/'vendor/current.js').write_text('new SDK')
                return {'hps_sdk_vendor': staged}
            with patch.object(dev,'build',side_effect=build), patch.object(dev,'app_running',return_value=False), patch('builtins.print'):
                app = dev.prepare(repo,base,state,'local')
            vendor = app/'resources/app/extensions/hypeproof-chat/dist/vendor'
            self.assertFalse((vendor/'stale.js').exists())
            self.assertEqual((vendor/'current.js').read_text(),'new SDK')
            self.assertEqual(dev.file_manifest(base),before)
            self.assertEqual(json.loads((state/'receipt.json').read_text())['sdk_vendor'],staged)

    def test_windows_identity_does_not_rename_shell_or_mutate_installed_app(self):
        with tempfile.TemporaryDirectory() as tmp:
            app = Path(tmp)/'Studio'; root = app/'resources/app'; root.mkdir(parents=True)
            (root/'product.json').write_text(json.dumps({'nameShort':'HypeProof Studio', 'win32AppUserModelId':'HypeProof.Studio', 'updateUrl':'https://example.com'}), encoding='utf-8')
            (root/'package.json').write_text('{"name":"HypeProof Studio"}', encoding='utf-8')
            (app/'HypeProof Studio.exe').write_bytes(b'original signed shell')
            dev.configure_copy(app, 'windows-test')
            product = json.loads((root/'product.json').read_text(encoding='utf-8'))
            self.assertEqual(product['nameShort'], 'HypeProof Studio Dev')
            self.assertEqual(product['win32AppUserModelId'], 'HypeProof.Studio.Dev.windows-test')
            self.assertNotIn('updateUrl', product)
            self.assertEqual((app/'HypeProof Studio.exe').read_bytes(), b'original signed shell')
            self.assertEqual(json.loads((root/'package.json').read_text())['name'], 'HypeProof Studio')
            # Windows Safe Storage is per user-data directory, so the package stays untouched.
            self.assertNotIn('productName', json.loads((root/'package.json').read_text()))

    def test_windows_inspection_is_scoped_and_fails_closed(self):
        with patch.object(dev.subprocess, 'run', return_value=subprocess.CompletedProcess([], 1)) as inspect:
            self.assertFalse(dev.app_running(Path('isolated-dev')))
            self.assertEqual(inspect.call_args.kwargs['env']['HPS_DEV_APP_PATH'], str(Path('isolated-dev').resolve()))
            self.assertNotIn(str(Path('isolated-dev').resolve()), inspect.call_args.args[0][-1])
        with patch.object(dev.subprocess, 'run', return_value=subprocess.CompletedProcess([], 3)):
            with self.assertRaises(RuntimeError): dev.app_running(Path('isolated-dev'))

    def test_lock_excludes_another_windows_build(self):
        if os.name != 'nt': self.skipTest('Windows byte-range locking')
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp)
            with dev.locked(state):
                with self.assertRaisesRegex(RuntimeError, 'Another development build'):
                    with dev.locked(state): pass
            with dev.locked(state): pass

    def test_explicit_cli_is_resolved_without_shell_or_credential_access(self):
        with tempfile.TemporaryDirectory() as tmp:
            exe = Path(tmp)/'CLI with spaces.exe'; exe.write_bytes(b'cli')
            self.assertEqual(dev.resolve_cli('codex', exe), str(exe.resolve()))
            with self.assertRaises(RuntimeError): dev.resolve_cli('codex', Path(tmp)/'missing.exe')

    def test_local_setup_refuses_a_production_service_before_reading_secrets(self):
        with tempfile.TemporaryDirectory() as tmp:
            with patch.object(dev, 'urlopen') as fetch:
                fetch.return_value.__enter__.return_value.read.return_value = b'{"service":"hypeproof-studio-api","env":"production"}'
                with self.assertRaisesRegex(RuntimeError, 'development Service'):
                    dev.setup_local_participant(Path(tmp)/'repo', Path(tmp)/'state')
                self.assertEqual(fetch.call_count, 1)

    def test_rejects_generated_js_shadowing_edited_typescript(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);src=root/'extensions/hypeproof-chat/webview-ui/src';src.mkdir(parents=True)
            (src/'WorkBrief.tsx').write_text('new UI')
            (src/'WorkBrief.js').write_text('stale UI')
            with patch.object(dev,'run') as run:
                with self.assertRaisesRegex(RuntimeError,'Shadowed TypeScript'):
                    dev.build(root,root/'stage')
                run.assert_not_called()

    def test_forbids_source_and_installed_app_overlap(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for state in (root/'repo', root/'repo/cache', root/'base/inside', root):
                with self.assertRaises(ValueError): dev.validate_paths(root/'repo', root/'base', state)

    def test_requires_owned_state_and_rejects_other_checkout(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); state = root/'state'; state.mkdir(); (state/'keep').write_text('do not overwrite')
            with self.assertRaises(ValueError): dev.validate_paths(root/'repo', root/'base', state)
            (state/'owner.json').write_text(json.dumps({'format':dev.FORMAT,'repo':str((root/'repo').resolve())}))
            dev.validate_paths(root/'repo',root/'base',state)
            with self.assertRaises(ValueError): dev.validate_paths(root/'other',root/'base',state)

    def test_helper_names_preserved_while_identity_isolated(self):
        with tempfile.TemporaryDirectory() as tmp:
            app = Path(tmp)/'dev.app'; root = app/'Contents/Resources/app'; root.mkdir(parents=True)
            (root/'product.json').write_text(json.dumps({'nameShort':'HypeProof Studio','updateUrl':'https://example.com'}))
            (root/'package.json').write_text('{"name":"HypeProof Studio"}')
            info = app/'Contents/Info.plist';info.write_bytes(plistlib.dumps({'CFBundleName':'HypeProof Studio','CFBundleExecutable':'HypeProof Studio','CFBundleIdentifier':'ai.hypeproof.studio','CFBundleURLTypes':[]}))
            dev.configure_copy(app,'test')
            actual = plistlib.loads(info.read_bytes())
            self.assertEqual(actual['CFBundleName'],'HypeProof Studio')
            self.assertEqual(actual['CFBundleExecutable'],'HypeProof Studio')
            self.assertNotEqual(actual['CFBundleIdentifier'],'ai.hypeproof.studio')
            self.assertNotIn('CFBundleURLTypes',actual)
            dev.configure_copy(app,'abcdef123456',account_preview=True)
            preview = plistlib.loads(info.read_bytes())
            self.assertEqual(preview['CFBundleURLTypes'][0]['CFBundleURLSchemes'], ['hypeproof-studio-dev-abcdef123456'])
            state = Path(tmp)/'state'; settings = state/'user-data/User/settings.json';settings.parent.mkdir(parents=True)
            settings.write_text(json.dumps({'hypeproofChat.accountsPreview': True}))
            with patch.object(dev, 'run') as invoked:
                dev.register_account_protocol(app, state)
                self.assertEqual(invoked.call_args.args[0][-1], app)
            settings.write_text(json.dumps({'hypeproofChat.accountsPreview': False}))
            with patch.object(dev, 'run') as invoked:
                dev.register_account_protocol(app, state)
                invoked.assert_not_called()

            self.assertEqual(json.loads((root/'package.json').read_text())['name'],'HypeProof Studio')
            self.assertNotIn('updateUrl',json.loads((root/'product.json').read_text()))
            # #4654 step 1: the copy's Electron name, and so its keychain item, is its own.
            self.assertEqual(json.loads((root/'package.json').read_text())['productName'],'HypeProof Studio Dev')
            self.assertEqual(dev.electron_app_name(app),'HypeProof Studio Dev')
            self.assertEqual(dev.safe_storage_item(app),'HypeProof Studio Dev Safe Storage')

    def test_safe_storage_item_follows_electron_name_order(self):
        with tempfile.TemporaryDirectory() as tmp:
            app = Path(tmp)/'x.app'; root = app/'Contents/Resources/app'; root.mkdir(parents=True)
            manifest = root/'package.json'
            for content, expected in (({'name':'HypeProof Studio'}, 'HypeProof Studio Safe Storage'),
                                      ({'name':'HypeProof Studio','productName':' Other '}, 'Other Safe Storage'),
                                      ({'name':'HypeProof Studio','productName':''}, 'HypeProof Studio Safe Storage')):
                manifest.write_text(json.dumps(content))
                self.assertEqual(dev.safe_storage_item(app), expected)
            manifest.write_text('{}')
            with self.assertRaises(RuntimeError): dev.safe_storage_item(app)

    def mac_fixture(self, root, base_package, identities='', listing_fails=False):
        repo = root/'repo'; base = root/'installed.app'; state = root/'state'; state.mkdir()
        source = repo/'extensions/hypeproof-chat'; source.mkdir(parents=True)
        (source/'package.json').write_text('{"name":"hypeproof-chat"}', encoding='utf-8')
        payload = base/'Contents/Resources/app'; shipped = payload/'extensions/hypeproof-chat'
        (shipped/'dist').mkdir(parents=True); (shipped/'webview-ui/dist').mkdir(parents=True)
        (payload/'product.json').write_text('{"nameShort":"HypeProof Studio"}', encoding='utf-8')
        (payload/'package.json').write_text(json.dumps(base_package), encoding='utf-8')
        (shipped/'package.json').write_text('{"name":"hypeproof-chat"}', encoding='utf-8')
        (shipped/'dist/extension.js').write_text('official', encoding='utf-8')
        (base/'Contents/Info.plist').write_bytes(plistlib.dumps({'CFBundleName':'HypeProof Studio','CFBundleExecutable':'HypeProof Studio','CFBundleIdentifier':'ai.hypeproof.studio'}))
        self.init_repo(repo)
        def build(repo, stage):
            (stage/'webview').mkdir(parents=True, exist_ok=True)
            (stage/'extension.js').write_text('current local source', encoding='utf-8')
            (stage/'webview/index.html').write_text('current webview', encoding='utf-8')
            return {}
        calls = []
        def run(args, **kwargs):
            # Stands in for every external command: the tests never reach the real keychain.
            args = [str(a) for a in args]
            calls.append(args)
            if args[0] == '/usr/bin/ditto':
                shutil.copytree(args[1], args[2], symlinks=True)
            if args[:2] == ['security', 'find-identity']:
                if listing_fails:
                    raise subprocess.CalledProcessError(1, args)
                return subprocess.CompletedProcess(args, 0, stdout=identities, stderr='')
            if args[:3] == ['codesign', '-d', '-r-']:
                signer = next(c[4] for c in calls if c[:4] == ['codesign', '--force', '--deep', '--sign'])
                leaf = '' if signer == '-' else f' and certificate leaf = H"{signer.lower()}"'
                return subprocess.CompletedProcess(args, 0, stdout='', stderr=f'Executable=x\ndesignated => identifier "{dev.DEV_BUNDLE_ID}"{leaf}\n')
            return subprocess.CompletedProcess(args, 0, stdout='', stderr='')
        return repo, base, state, build, run, calls

    def mac_prepare(self, tmp, identities='', listing_fails=False, env=None):
        repo, base, state, build, run, calls = self.mac_fixture(Path(tmp), {'name':'HypeProof Studio'}, identities, listing_fails)
        original = dev.file_manifest(base)
        with patch.dict(os.environ, env or {}, clear=False), patch.object(dev, 'build', side_effect=build), \
             patch.object(dev, 'app_running', return_value=False), patch.object(dev, 'run', side_effect=run), patch('builtins.print'):
            if env is None:
                os.environ.pop('HPS_DEV_SIGNING_IDENTITY', None)
            try:
                dev.prepare(repo, base, state, 'local', chalk='off')
                error = None
            except RuntimeError as caught:
                error = caught
        receipt = json.loads((state/'receipt.json').read_text()) if (state/'receipt.json').exists() else None
        signs = [c for c in calls if c[:4] == ['codesign', '--force', '--deep', '--sign']]
        self.assertEqual(dev.file_manifest(base), original)
        for c in signs:
            self.assertNotEqual(Path(c[-1]), base)
        return state, receipt, signs, error

    # Two listing sections name the same identity; an untrusted suffix still counts.
    SHA_A = 'A' * 40
    SHA_B = 'B' * 40
    LISTING_ONE = ('Policy: Code Signing\n  Matching identities\n'
                   f'  1) {SHA_A} "HypeProof Studio Dev Signing" (CSSMERR_TP_NOT_TRUSTED)\n'
                   f'  2) {SHA_B} "HypeProof Studio Dev Signing Old"\n     2 identities found\n\n'
                   '  Valid identities only\n'
                   f'  1) {SHA_A} "HypeProof Studio Dev Signing"\n     1 valid identities found\n')

    def test_signing_with_no_matching_identity_stays_ad_hoc(self):
        with tempfile.TemporaryDirectory() as tmp:
            listing = f'  1) {self.SHA_B} "HypeProof Studio Dev Signing Old"\n  2) {self.SHA_A} "Other HypeProof Studio Dev Signing"\n'
            state, receipt, signs, error = self.mac_prepare(tmp, listing)
            self.assertIsNone(error)
            self.assertEqual([s[4] for s in signs], ['-'])
            self.assertEqual(receipt['signing'], {'mode':'adhoc','identity_sha1':None,'designated_requirement':'identifier "ai.hypeproof.studio.dev"'})

    def test_signing_with_one_matching_identity_uses_its_hash(self):
        with tempfile.TemporaryDirectory() as tmp:
            state, receipt, signs, error = self.mac_prepare(tmp, self.LISTING_ONE)
            self.assertIsNone(error)
            self.assertEqual([s[4] for s in signs], [self.SHA_A])
            self.assertEqual(receipt['signing']['mode'], 'identity')
            self.assertEqual(receipt['signing']['identity_sha1'], self.SHA_A)
            self.assertIn('certificate leaf = H"' + self.SHA_A.lower() + '"', receipt['signing']['designated_requirement'])
            self.assertIn('identifier "ai.hypeproof.studio.dev"', receipt['signing']['designated_requirement'])

    def test_signing_identity_name_can_be_overridden(self):
        with tempfile.TemporaryDirectory() as tmp:
            state, receipt, signs, error = self.mac_prepare(tmp, self.LISTING_ONE, env={'HPS_DEV_SIGNING_IDENTITY':'HypeProof Studio Dev Signing Old'})
            self.assertIsNone(error)
            self.assertEqual([s[4] for s in signs], [self.SHA_B])

    def test_signing_with_two_matching_identities_stops_before_signing(self):
        with tempfile.TemporaryDirectory() as tmp:
            listing = self.LISTING_ONE + f'  3) {"C" * 40} "HypeProof Studio Dev Signing"\n'
            state, receipt, signs, error = self.mac_prepare(tmp, listing)
            self.assertRegex(str(error), '2 code-signing identities are named "HypeProof Studio Dev Signing"')
            self.assertEqual(signs, [])
            self.assertIsNone(receipt)
            self.assertEqual(list(state.glob('candidate-*')), [])
            self.assertFalse((state/'HypeProof Studio Dev.app').exists())

    def test_signing_stops_when_identities_cannot_be_listed(self):
        with tempfile.TemporaryDirectory() as tmp:
            state, receipt, signs, error = self.mac_prepare(tmp, listing_fails=True)
            self.assertRegex(str(error), 'Could not list code-signing identities')
            self.assertEqual(signs, [])
            self.assertIsNone(receipt)
            self.assertEqual(list(state.glob('candidate-*')), [])

    def test_bundle_identifier_is_fixed_while_other_identity_stays_per_worktree(self):
        with tempfile.TemporaryDirectory() as tmp:
            seen = []
            for identifier in ('aaaaaaaaaaaa', 'bbbbbbbbbbbb'):
                app = Path(tmp)/identifier/'dev.app'; root = app/'Contents/Resources/app'; root.mkdir(parents=True)
                (root/'product.json').write_text(json.dumps({'nameShort':'HypeProof Studio'}))
                (root/'package.json').write_text('{"name":"HypeProof Studio"}')
                (app/'Contents/Info.plist').write_bytes(plistlib.dumps({'CFBundleName':'HypeProof Studio','CFBundleExecutable':'HypeProof Studio','CFBundleIdentifier':'ai.hypeproof.studio'}))
                dev.configure_copy(app, identifier, account_preview=True)
                info = plistlib.loads((app/'Contents/Info.plist').read_bytes())
                product = json.loads((root/'product.json').read_text())
                self.assertEqual(info['CFBundleIdentifier'], 'ai.hypeproof.studio.dev')
                self.assertEqual(product['dataFolderName'], '.hypeproof-studio-dev-' + identifier)
                self.assertEqual(product['applicationName'], 'hypeproof-studio-dev-' + identifier)
                self.assertEqual(product['urlProtocol'], 'hypeproof-studio-dev-' + identifier)
                self.assertEqual(info['CFBundleURLTypes'][0]['CFBundleURLSchemes'], ['hypeproof-studio-dev-' + identifier])
                seen.append((product['dataFolderName'], product['applicationName'], product['urlProtocol']))
            self.assertNotEqual(seen[0], seen[1])

    def test_mac_prepare_records_own_safe_storage_and_keeps_installed_item(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, base, state, build, run, calls = self.mac_fixture(Path(tmp), {'name':'HypeProof Studio'})
            original = dev.file_manifest(base)
            with patch.object(dev, 'build', side_effect=build), patch.object(dev, 'app_running', return_value=False), \
                 patch.object(dev, 'run', side_effect=run), patch('builtins.print'):
                app = dev.prepare(repo, base, state, 'local', chalk='off')
            receipt = json.loads((state/'receipt.json').read_text(encoding='utf-8'))
            self.assertEqual(receipt['safe_storage_item'], 'HypeProof Studio Dev Safe Storage')
            self.assertEqual(dev.safe_storage_item(app), receipt['safe_storage_item'])
            self.assertEqual(dev.safe_storage_item(base), 'HypeProof Studio Safe Storage')
            self.assertEqual(dev.file_manifest(base), original)
            self.assertEqual(json.loads((app/'Contents/Resources/app/package.json').read_text())['name'], 'HypeProof Studio')
            self.assertTrue(any(c[0] == 'codesign' for c in calls))

    def test_mac_prepare_refuses_a_copy_that_would_share_the_installed_item(self):
        with tempfile.TemporaryDirectory() as tmp:
            # Negative control: an installed app already named like the copy would share its item.
            repo, base, state, build, run, calls = self.mac_fixture(Path(tmp), {'name':'HypeProof Studio','productName':'HypeProof Studio Dev'})
            original = dev.file_manifest(base)
            with patch.object(dev, 'build', side_effect=build), patch.object(dev, 'app_running', return_value=False), \
                 patch.object(dev, 'run', side_effect=run), patch('builtins.print'):
                with self.assertRaisesRegex(RuntimeError, 'installed app\'s keychain item "HypeProof Studio Dev Safe Storage"'):
                    dev.prepare(repo, base, state, 'local', chalk='off')
            self.assertFalse(any(c[0] == 'codesign' for c in calls))
            self.assertEqual(list(state.glob('candidate-*')), [])
            self.assertFalse((state/'HypeProof Studio Dev.app').exists())
            self.assertFalse((state/'receipt.json').exists())
            self.assertEqual(dev.file_manifest(base), original)

    def test_windows_account_protocol_is_unique_and_keeps_owned_profile(self):
        with tempfile.TemporaryDirectory() as tmp:
            app=Path(tmp)/'Windows Dev';resources=app/'resources/app';resources.mkdir(parents=True)
            (resources/'product.json').write_text(json.dumps({'urlProtocol':'hypeproof-studio-dev-abcdef123456'}))
            state=Path(tmp)/'owned state';settings=state/'user-data/User/settings.json';settings.parent.mkdir(parents=True)
            settings.write_text(json.dumps({'hypeproofChat.accountsPreview':True}))
            with patch.object(dev.os,'name','nt'),patch.object(dev,'run') as invoked:
                dev.register_account_protocol(app,state)
                calls=[c.args[0] for c in invoked.call_args_list]
                self.assertEqual(len(calls),3)
                self.assertTrue(all('hypeproof-studio-dev-abcdef123456' in c[2] for c in calls))
                self.assertIn('--user-data-dir=',calls[-1][-2])
                self.assertTrue(calls[-1][-2].endswith('"%1"'))
            (resources/'product.json').write_text(json.dumps({'urlProtocol':'hypeproof-studio'}))
            with self.assertRaisesRegex(RuntimeError,'isolated'):
                dev.register_account_protocol(app,state)

    def test_process_inspection_fails_closed(self):
        for code,expected in [(0,True),(1,False)]:
            with patch.object(dev.subprocess,'run',return_value=subprocess.CompletedProcess([],code)):
                self.assertEqual(dev.app_running(Path('/tmp/test.app')),expected)
        with patch.object(dev.subprocess,'run',return_value=subprocess.CompletedProcess([],3)):
            with self.assertRaises(RuntimeError): dev.app_running(Path('/tmp/test.app'))

    def test_local_default_and_preserve_user_settings(self):
        source={'editor.fontSize':20,'workbench.colorCustomizations':{'editor.background':'#111111'}}
        result=dev.settings_for(source,'local','test')
        self.assertEqual(result['editor.fontSize'],20)
        self.assertEqual(result['workbench.colorCustomizations']['editor.background'],'#111111')
        self.assertEqual(result['hypeproofChat.proxyUrl'],'http://127.0.0.1:8787/v1')
        self.assertEqual(result['update.mode'],'none')
        self.assertNotIn('window.title',source)

    def test_dev_copy_never_stages_an_app_update(self):
        # #5430: an inherited `true` must not survive; the Dev copy never downloads a release into the temp folder.
        for source in ({}, {'hypeproofChat.autoUpdate': True}):
            for service in ('local', 'live'):
                self.assertIs(dev.settings_for(source, service, 'test')['hypeproofChat.autoUpdate'], False)
        self.assertIs(dev.settings_for({}, 'local', 'account', True)['hypeproofChat.autoUpdate'], False)

    def test_account_preview_is_local_and_explicit(self):
        preview = dev.settings_for({}, 'local', 'account', True)
        self.assertTrue(preview['hypeproofChat.accountsPreview'])
        self.assertEqual(preview['hypeproofChat.proxyUrl'], 'http://127.0.0.1:8793/v1')
        self.assertEqual(preview['hypeproofChat.siteBase'], 'http://localhost:3193')
        self.assertFalse(dev.settings_for(preview, 'local', 'account')['hypeproofChat.accountsPreview'])
        with self.assertRaises(ValueError):
            dev.settings_for({}, 'live', 'account', True)

    def test_file_manifest_detects_payload_change(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);(root/'binary').write_bytes(b'old');before=dev.file_manifest(root)
            (root/'binary').write_bytes(b'new');self.assertNotEqual(before,dev.file_manifest(root))

    def test_running_app_is_not_modified_or_built(self):
        with patch.object(dev,'app_running',return_value=True),patch.object(dev,'build') as build:
            with self.assertRaises(RuntimeError): dev.prepare(Path('/repo'),Path('/base'),Path('/state'),'local')
            build.assert_not_called()

    def test_early_exit_is_not_reported_as_success(self):
        with tempfile.TemporaryDirectory() as tmp:
            state=Path(tmp);app=state/'dev.app';(app/'Contents').mkdir(parents=True)
            (app/'Contents/Info.plist').write_bytes(plistlib.dumps({'CFBundleExecutable':'HypeProof Studio'}))
            with patch.dict(os.environ, {'HPS_TEST_TOKEN':'unrelated-test-account', 'HPS_TEST_E2E':'1'}),patch.object(dev.subprocess,'Popen') as popen,patch.object(dev.time,'sleep'):
                popen.return_value.poll.return_value=1
                with self.assertRaises(RuntimeError): dev.launch(app,state)
                self.assertEqual(popen.call_args.kwargs['env']['HPS_DEV_TOKEN_FILE'],str(state/'local-participant-token.txt'))
                self.assertTrue(any('--user-data-dir=' in s for s in popen.call_args.args[0]))
                self.assertNotIn('HPS_TEST_TOKEN', popen.call_args.kwargs['env'])
                self.assertNotIn('HPS_TEST_E2E', popen.call_args.kwargs['env'])

    def test_launch_uses_one_cdp_flag_and_platform_process_options(self):
        # Both branches run on any host: os.name is patched only around launch().
        for system, layout in (('posix', 'dev.app'), ('nt', 'Studio Dev')):
            with tempfile.TemporaryDirectory() as tmp:
                state = Path(tmp); app = state/layout; expected = app/'HypeProof Studio.exe'
                if system == 'posix':
                    (app/'Contents').mkdir(parents=True); expected = app/'Contents/MacOS/HypeProof Studio'
                    (app/'Contents/Info.plist').write_bytes(plistlib.dumps({'CFBundleExecutable':'HypeProof Studio'}))
                with patch.object(dev.os,'name',system),patch.object(dev.subprocess,'CREATE_NEW_PROCESS_GROUP',0x200,create=True),patch.object(dev,'_clear_stale_ipc_socket') as clear,patch.object(dev.subprocess,'Popen') as popen,patch.object(dev.time,'sleep'),patch('builtins.print'):
                    popen.return_value.poll.return_value=None
                    dev.launch(app,state); dev.launch(app,state,cdp_port=9333); dev.launch(app,state,cdp_port=0)
                default, debug, zero = (c.args[0] for c in popen.call_args_list)
                self.assertEqual((default[0], debug[0]), (str(expected), str(expected)))
                self.assertEqual([a for a in default if a.startswith('--remote-debugging')], [])
                self.assertEqual([a for a in debug if a.startswith('--remote-debugging')], ['--remote-debugging-port=9333'])
                # Port 0 asks Chromium for any free port: it is a value, not "off".
                self.assertEqual([a for a in zero if a.startswith('--remote-debugging')], ['--remote-debugging-port=0'])
                if system == 'nt':
                    clear.assert_not_called()
                    self.assertEqual(popen.call_args.kwargs['creationflags'], 0x200)
                    self.assertNotIn('start_new_session', popen.call_args.kwargs)
                else:
                    self.assertEqual(clear.call_args_list, [call(state/'user-data')]*3)
                    self.assertTrue(popen.call_args.kwargs['start_new_session'])
                    self.assertNotIn('creationflags', popen.call_args.kwargs)

    def test_run_passes_cdp_port_to_launch_and_rejects_debug_port(self):
        # review-pr.sh calls `studio-dev.py run ... --cdp-port N`; #1458's duplicate --debug-port stays rejected.
        with tempfile.TemporaryDirectory() as tmp:
            def argv(flag): return ['studio-dev.py', 'run', '--provider', 'service', flag, '9333', '--state-dir', str(Path(tmp)/'state')]
            # Darwin/arm64 is patched only so the supported-host check passes on any runner.
            with patch.object(dev.platform,'system',return_value='Darwin'),patch.object(dev.platform,'machine',return_value='arm64'),patch.object(dev,'prepare'),patch.object(dev,'launch') as launch:
                with patch.object(dev.sys,'argv',argv('--cdp-port')):
                    dev.main()
                launch.assert_called_once()
                self.assertEqual(launch.call_args.kwargs['cdp_port'], 9333)
                with patch.object(dev.sys,'argv',argv('--debug-port')),patch.object(dev.sys,'stderr',new_callable=io.StringIO) as stderr:
                    with self.assertRaises(SystemExit) as exited: dev.main()
                self.assertEqual(exited.exception.code, 2)
                self.assertIn('unrecognized arguments: --debug-port', stderr.getvalue())

    def test_inmemory_secrets_only_when_asked(self):
        # cr-e2e (#1400): scripts/cr-dev-kit.sh launches the copy without the OS keychain; a plain run keeps it.
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp); app = state/'dev.app'; (app/'Contents').mkdir(parents=True)
            (app/'Contents/Info.plist').write_bytes(plistlib.dumps({'CFBundleExecutable':'HypeProof Studio'}))
            with patch.object(dev.os,'name','posix'),patch.object(dev,'_clear_stale_ipc_socket'),patch.object(dev.subprocess,'Popen') as popen,patch.object(dev.time,'sleep'),patch('builtins.print'):
                popen.return_value.poll.return_value=None
                dev.launch(app,state); dev.launch(app,state,inmemory_secrets=True)
            plain, kit = (c.args[0] for c in popen.call_args_list)
            self.assertNotIn('--use-inmemory-secretstorage', plain)
            self.assertEqual(kit.count('--use-inmemory-secretstorage'), 1)
            self.assertEqual([a for a in kit if a != '--use-inmemory-secretstorage'], plain)
            # #5425: the extension reads this mark to move a rehearsal seat without a reload. A plain run
            # never carries it, even when the caller's shell has it set.
            plain_env, kit_env = (c.kwargs['env'] for c in popen.call_args_list)
            self.assertEqual(kit_env.get('HPS_DEV_INMEMORY_SECRETS'), '1')
            self.assertNotIn('HPS_DEV_INMEMORY_SECRETS', plain_env)
            with patch.dict(os.environ, {'HPS_DEV_INMEMORY_SECRETS': '1'}),patch.object(dev.os,'name','posix'),patch.object(dev,'_clear_stale_ipc_socket'),patch.object(dev.subprocess,'Popen') as popen2,patch.object(dev.time,'sleep'),patch('builtins.print'):
                popen2.return_value.poll.return_value=None
                dev.launch(app,state)
            self.assertNotIn('HPS_DEV_INMEMORY_SECRETS', popen2.call_args.kwargs['env'])
            argv = ['studio-dev.py', 'run', '--provider', 'service', '--inmemory-secrets', '--state-dir', str(state/'state')]
            with patch.object(dev.platform,'system',return_value='Darwin'),patch.object(dev.platform,'machine',return_value='arm64'),patch.object(dev,'prepare'),patch.object(dev,'launch') as launch,patch.object(dev.sys,'argv',argv):
                dev.main()
            self.assertTrue(launch.call_args.kwargs['inmemory_secrets'])

    def test_inmemory_secrets_note_only_when_asked(self):
        # #4954: the in-memory store is lost on a window reload, so a first sign-in that opens a
        # folder is lost too. The launcher says so for --inmemory-secrets launches only.
        with tempfile.TemporaryDirectory() as tmp:
            state = Path(tmp); app = state/'dev.app'; (app/'Contents').mkdir(parents=True)
            (app/'Contents/Info.plist').write_bytes(plistlib.dumps({'CFBundleExecutable':'HypeProof Studio'}))
            outputs = []
            for asked in (False, True):
                with patch.object(dev.os,'name','posix'),patch.object(dev,'_clear_stale_ipc_socket'),patch.object(dev.subprocess,'Popen') as popen,patch.object(dev.time,'sleep'),patch.object(dev.sys,'stdout',new_callable=io.StringIO) as stdout:
                    popen.return_value.poll.return_value=None
                    dev.launch(app,state,inmemory_secrets=asked)
                outputs.append([line for line in stdout.getvalue().splitlines() if line.startswith('NOTE:')])
            plain, kit = outputs
            self.assertEqual(plain, [])
            self.assertEqual(len(kit), 1)
            self.assertIn('reload', kit[0])
            self.assertIn('sign in again', kit[0])

    def test_run_notes_free_start_version_once(self):
        # #4957: the Dev app's version is the extension package.json value, so the signed-out
        # free start is refused as an unsupported version. Every run says so, once.
        with tempfile.TemporaryDirectory() as tmp:
            argv = ['studio-dev.py', 'run', '--provider', 'service', '--state-dir', str(Path(tmp)/'state')]
            with patch.object(dev.platform,'system',return_value='Darwin'),patch.object(dev.platform,'machine',return_value='arm64'),patch.object(dev,'prepare'),patch.object(dev,'launch') as launch,patch.object(dev.sys,'argv',argv),patch.object(dev.sys,'stdout',new_callable=io.StringIO) as stdout:
                dev.main()
            launch.assert_called_once()
            notes = [line for line in stdout.getvalue().splitlines() if line.startswith('NOTE:') and 'free start' in line]
            self.assertEqual(len(notes), 1)
            self.assertIn('package.json', notes[0])
            self.assertIn('release or rc build', notes[0])

    def prepared_fixture(self, root):
        repo = root/'repo'; base = root/'installed'; state = root/'state'; state.mkdir()
        source = repo/'extensions/hypeproof-chat'; source.mkdir(parents=True)
        (source/'package.json').write_text('{"name":"hypeproof-chat"}', encoding='utf-8')
        payload = base/'resources/app'; shipped = payload/'extensions/hypeproof-chat'
        (shipped/'dist').mkdir(parents=True); (shipped/'webview-ui/dist').mkdir(parents=True)
        (payload/'product.json').write_text('{"nameShort":"HypeProof Studio"}', encoding='utf-8')
        (shipped/'package.json').write_text('{"name":"hypeproof-chat"}', encoding='utf-8')
        (shipped/'dist/extension.js').write_text('official', encoding='utf-8')
        (base/'HypeProof Studio.exe').write_bytes(b'signed shell')
        self.init_repo(repo)
        old = state/'HypeProof Studio Dev'; old.mkdir(); (old/'marker.txt').write_text('old development app', encoding='utf-8')
        return repo, base, state, old

    @staticmethod
    def stub_build(_repo, stage):
        (stage/'webview').mkdir(parents=True, exist_ok=True)
        (stage/'extension.js').write_text('new build', encoding='utf-8')
        (stage/'webview/index.html').write_text('new webview', encoding='utf-8')
        return {}

    def test_successful_switch_leaves_no_previous_app_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, base, state, old = self.prepared_fixture(Path(tmp))
            with patch.object(dev, 'build', side_effect=self.stub_build), patch.object(dev, 'app_running', return_value=False), patch('builtins.print'):
                app = dev.prepare(repo, base, state, 'local')
            self.assertEqual(sorted(p.name for p in state.glob('previous-*.inactive')), [])
            self.assertFalse((app/'marker.txt').exists())
            self.assertEqual((dev.app_resources(app)/'extensions/hypeproof-chat/webview-ui/dist/index.html').read_text(encoding='utf-8'), 'new webview')
            receipt = json.loads((state/'receipt.json').read_text(encoding='utf-8'))
            self.assertIsNone(receipt['previous_app'])

    def test_failed_switch_restores_previous_app_and_does_not_discard_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, base, state, old = self.prepared_fixture(Path(tmp))
            real_rename = dev.Path.rename
            def failing_rename(path, target):
                if path.name.startswith('candidate-') and Path(target).name == 'HypeProof Studio Dev':
                    raise OSError('simulated rename failure')
                return real_rename(path, target)
            with patch.object(dev, 'build', side_effect=self.stub_build), patch.object(dev, 'app_running', return_value=False), \
                 patch.object(dev.Path, 'rename', failing_rename), patch('builtins.print'):
                with self.assertRaisesRegex(OSError, 'simulated rename failure'):
                    dev.prepare(repo, base, state, 'local')
            self.assertEqual((old/'marker.txt').read_text(encoding='utf-8'), 'old development app')
            self.assertEqual(sorted(p.name for p in state.glob('previous-*.inactive')), [])

    def test_prune_removes_only_matching_inactive_app_folders(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, base, state, old = self.prepared_fixture(Path(tmp))
            stale = state/('previous-' + 'a' * 32 + '.inactive'); stale.mkdir(); (stale/'payload.bin').write_bytes(b'x' * 16)
            other_name = state/'previous-notahex.inactive'; other_name.mkdir()
            stray_file = state/('previous-' + 'b' * 32 + '.inactive'); stray_file.write_text('not a folder', encoding='utf-8')
            user_data = state/'user-data/User'; user_data.mkdir(parents=True); (user_data/'settings.json').write_text('{}', encoding='utf-8')
            with patch.object(dev, 'build', side_effect=self.stub_build), patch.object(dev, 'app_running', return_value=False), patch('builtins.print'):
                dev.prepare(repo, base, state, 'local')
            self.assertFalse(stale.exists())
            self.assertTrue(other_name.is_dir())
            self.assertTrue(stray_file.is_file())
            self.assertTrue((user_data/'settings.json').is_file())

    def test_failed_discard_warns_and_keeps_the_build(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, base, state, old = self.prepared_fixture(Path(tmp))
            real_rmtree = dev.shutil.rmtree
            def rmtree(path, *args, **kwargs):
                if Path(path).name.startswith('previous-'):
                    raise OSError('simulated busy folder')
                return real_rmtree(path, *args, **kwargs)
            with patch.object(dev, 'build', side_effect=self.stub_build), patch.object(dev, 'app_running', return_value=False), \
                 patch.object(dev.shutil, 'rmtree', side_effect=rmtree), patch('sys.stdout', new_callable=io.StringIO), patch('sys.stderr', new_callable=io.StringIO) as err:
                app = dev.prepare(repo, base, state, 'local')
            self.assertIn('could not remove previous development app', err.getvalue())
            self.assertEqual((dev.app_resources(app)/'extensions/hypeproof-chat/webview-ui/dist/index.html').read_text(encoding='utf-8'), 'new webview')
            receipt = json.loads((state/'receipt.json').read_text(encoding='utf-8'))
            self.assertIsNotNone(receipt['previous_app'])
            self.assertTrue(Path(receipt['previous_app']).is_dir())

class DevChalkTests(DevLauncherTests):
    def chalk_fixture(self, root, origin='https://github.com/hypeproof/hypeproof-chalk.git', name='hypeproof-chalk', engines='>=1.116.0'):
        chalk = root/'hypeproof-chalk'; chalk.mkdir()
        (chalk/'package.json').write_text(json.dumps({'publisher': 'hypeproof', 'name': name, 'version': '0.1.0', 'engines': {'vscode': engines}}), encoding='utf-8')
        (chalk/'node_modules').mkdir()
        for args in [('init', '-q'), ('config', 'user.name', 'Chalk Test'), ('config', 'user.email', 'chalk@example.invalid'), ('remote', 'add', 'origin', origin), ('add', '.'), ('commit', '-qm', 'fixture')]:
            subprocess.run(['git', *args], cwd=chalk, check=True, capture_output=True)
        return chalk

    def chalk_base(self, base):
        cli = base/'bin/hypeproof-studio.cmd'
        cli.parent.mkdir(parents=True); cli.write_text('@echo off', encoding='utf-8')
        (base/'resources/app/product.json').write_text(json.dumps({'nameShort': 'HypeProof Studio', 'version': '2026.1103.0'}), encoding='utf-8')

    def test_chalk_cli_uses_the_shipped_platform_layout(self):
        self.assertEqual(dev.chalk_cli(Path('Windows Dev')), Path('Windows Dev/bin/hypeproof-studio.cmd'))
        self.assertEqual(dev.chalk_cli(Path('Mac Dev.app')), Path('Mac Dev.app/Contents/Resources/app/bin/hypeproof-studio'))

    @staticmethod
    def fake_run(npm_fails=False, calls=None):
        def fake(args, **kwargs):
            args = [str(a) for a in args]
            if calls is not None:
                calls.append(args)
            if args[0] in ('npm', shutil.which('npm') or 'npm'):
                if npm_fails:
                    raise subprocess.CalledProcessError(1, args)
                dist = Path(kwargs['cwd'])/'dist'; dist.mkdir(exist_ok=True)
                (dist/'hypeproof-chalk-0.1.0.vsix').write_bytes(b'synthetic vsix')
                return subprocess.CompletedProcess(args, 0)
            if args[0].endswith('hypeproof-studio.cmd'):
                extensions = Path(next(a.split('=', 1)[1] for a in args if a.startswith('--extensions-dir=')))
                folder = extensions/'hypeproof.hypeproof-chalk-0.1.0'
                if '--uninstall-extension' in args:
                    shutil.rmtree(folder, ignore_errors=True)
                else:
                    folder.mkdir(parents=True, exist_ok=True)
                    (folder/'package.json').write_text('{}', encoding='utf-8')
                return subprocess.CompletedProcess(args, 0)
            raise AssertionError('unexpected command: ' + repr(args))
        return fake

    def test_chalk_default_installs_built_vsix_and_records_checkout(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, base, state, _old = self.prepared_fixture(Path(tmp))
            self.chalk_base(base)
            chalk = self.chalk_fixture(Path(tmp))
            commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=chalk, text=True).strip()
            with patch.dict(os.environ, {'HPS_CHALK_CHECKOUT': str(chalk)}), patch.object(dev, 'build', side_effect=self.stub_build), patch.object(dev, 'run', side_effect=self.fake_run()), patch.object(dev, 'app_running', return_value=False), patch('builtins.print'):
                dev.prepare(repo, base, state, 'local', False, 'auto')
            self.assertTrue((state/'extensions/hypeproof.hypeproof-chalk-0.1.0/package.json').is_file())
            receipt = json.loads((state/'receipt.json').read_text(encoding='utf-8'))
            self.assertEqual(receipt['chalk']['commit'], commit)
            self.assertFalse(receipt['chalk']['dirty'])
            branch = subprocess.check_output(['git', 'branch', '--show-current'], cwd=chalk, text=True).strip()
            self.assertEqual(receipt['chalk']['ref'], branch)
            self.assertEqual(len(receipt['chalk']['vsix_sha256']), 64)

    def test_no_chalk_removes_installed_copy_and_never_builds(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, base, state, _old = self.prepared_fixture(Path(tmp))
            self.chalk_base(base)
            stale = state/'extensions/hypeproof.hypeproof-chalk-0.1.0'; stale.mkdir(parents=True)
            calls = []
            with patch.object(dev, 'build', side_effect=self.stub_build), patch.object(dev, 'run', side_effect=self.fake_run(calls=calls)), patch.object(dev, 'app_running', return_value=False), patch('builtins.print'):
                dev.prepare(repo, base, state, 'local', False, 'off')
            self.assertFalse(stale.exists())
            self.assertEqual(calls, [])
            self.assertIsNone(json.loads((state/'receipt.json').read_text(encoding='utf-8'))['chalk'])

    def mac_chalk_fixture(self, root, builtin=True):
        """A macOS base app with a CLI and, like the current release, a built-in Chalk."""
        repo, base, state, build, _run, _calls = self.mac_fixture(root, {'name': 'HypeProof Studio'})
        payload = base/'Contents/Resources/app'
        (payload/'product.json').write_text(json.dumps({'nameShort': 'HypeProof Studio', 'version': '2026.1103.0'}), encoding='utf-8')
        cli = payload/'bin/hypeproof-studio'; cli.parent.mkdir(parents=True); cli.write_text('#!/bin/sh', encoding='utf-8')
        if builtin:
            shipped = payload/'extensions/hypeproof-chalk'; (shipped/'dist').mkdir(parents=True)
            (shipped/'package.json').write_text('{"publisher":"hypeproof","name":"hypeproof-chalk"}', encoding='utf-8')
            (shipped/'dist/extension.js').write_text('built-in chalk', encoding='utf-8')
        return repo, base, state, build

    @staticmethod
    def mac_chalk_run(calls, at_codesign, after_ditto=None):
        """Fake ditto/codesign/npm/CLI. Like the real CLI, install fails while the app ships a built-in Chalk."""
        def fake(args, **kwargs):
            args = [str(a) for a in args]
            calls.append(args)
            if args[0] == '/usr/bin/ditto':
                shutil.copytree(args[1], args[2], symlinks=True)
                if after_ditto:
                    after_ditto(Path(args[2]))
            elif args[0] == 'codesign':
                if '--force' in args:
                    at_codesign.append((Path(args[-1])/'Contents/Resources/app/extensions/hypeproof-chalk').exists())
            elif args == ['security', 'find-identity', '-p', 'codesigning']:
                pass  # no local identity: the copy is signed ad hoc
            elif args[0] in ('npm', shutil.which('npm') or 'npm'):
                dist = Path(kwargs['cwd'])/'dist'; dist.mkdir(exist_ok=True)
                (dist/'hypeproof-chalk-0.1.0.vsix').write_bytes(b'synthetic vsix')
            elif Path(args[0]).parts[-2:] == ('bin', 'hypeproof-studio'):  # separators differ on Windows
                extensions = Path(next(a.split('=', 1)[1] for a in args if a.startswith('--extensions-dir=')))
                folder = extensions/'hypeproof.hypeproof-chalk-0.1.0'
                if '--uninstall-extension' in args:
                    shutil.rmtree(folder, ignore_errors=True)
                elif (Path(args[0]).parent.parent/'extensions/hypeproof-chalk').exists():
                    raise subprocess.CalledProcessError(1, args)
                else:
                    folder.mkdir(parents=True, exist_ok=True); (folder/'package.json').write_text('{}', encoding='utf-8')
            else:
                raise AssertionError('unexpected command: ' + repr(args))
            return subprocess.CompletedProcess(args, 0)
        return fake

    def prepare_mac_chalk(self, root, builtin=True, chalk='auto', after_ditto=None):
        repo, base, state, build = self.mac_chalk_fixture(root, builtin)
        checkout = self.chalk_fixture(root)
        original = dev.file_manifest(base)
        calls, at_codesign, app, error = [], [], None, None
        with patch.dict(os.environ, {'HPS_CHALK_CHECKOUT': str(checkout)}), patch.object(dev, 'build', side_effect=build), \
             patch.object(dev, 'run', side_effect=self.mac_chalk_run(calls, at_codesign, after_ditto)), \
             patch.object(dev, 'app_running', return_value=False), patch('builtins.print'):
            try:
                app = dev.prepare(repo, base, state, 'local', False, chalk)
            except Exception as caught:  # the base is checked first, whatever prepare raised
                error = caught
        return app, base, state, original, calls, at_codesign, error

    @staticmethod
    def installs(calls):
        return [c for c in calls if '--install-extension' in c]

    def test_t1_checkout_replaces_builtin_chalk_in_the_dev_copy_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            app, base, state, original, calls, at_codesign, error = self.prepare_mac_chalk(Path(tmp))
            self.assertTrue((base/'Contents/Resources/app/extensions/hypeproof-chalk/dist/extension.js').is_file(), 'base keeps its built-in Chalk')
            self.assertEqual(dev.file_manifest(base), original, 'base file manifest unchanged')
            self.assertIsNone(error, 'prepare succeeds')
            self.assertFalse((app/'Contents/Resources/app/extensions/hypeproof-chalk').exists(), 'candidate has no built-in Chalk')
            self.assertEqual(len(self.installs(calls)), 1, 'install runs once')
            self.assertTrue((state/'extensions/hypeproof.hypeproof-chalk-0.1.0/package.json').is_file())
            self.assertTrue(json.loads((state/'receipt.json').read_text(encoding='utf-8'))['chalk']['replaced_builtin'])
            self.assertEqual(at_codesign, [False], 'built-in Chalk is gone before codesign')

    def test_t2_no_chalk_keeps_the_builtin_chalk(self):
        with tempfile.TemporaryDirectory() as tmp:
            app, base, state, original, calls, _, error = self.prepare_mac_chalk(Path(tmp), chalk='off')
            self.assertEqual(dev.file_manifest(base), original, 'base file manifest unchanged')
            self.assertIsNone(error, 'prepare succeeds')
            self.assertTrue((app/'Contents/Resources/app/extensions/hypeproof-chalk/dist/extension.js').is_file(), 'Dev copy keeps the built-in Chalk')
            self.assertEqual(self.installs(calls), [])
            self.assertIsNone(json.loads((state/'receipt.json').read_text(encoding='utf-8'))['chalk'])

    def test_t3_older_app_without_builtin_chalk_installs(self):
        with tempfile.TemporaryDirectory() as tmp:
            app, base, state, original, calls, _, error = self.prepare_mac_chalk(Path(tmp), builtin=False)
            self.assertEqual(dev.file_manifest(base), original, 'base file manifest unchanged')
            self.assertIsNone(error, 'prepare succeeds')
            self.assertEqual(len(self.installs(calls)), 1)
            self.assertIs(json.loads((state/'receipt.json').read_text(encoding='utf-8'))['chalk']['replaced_builtin'], False)

    def test_t4_guard_refuses_a_target_that_resolves_into_the_base(self):
        with tempfile.TemporaryDirectory() as tmp:
            base_chalk = []
            def link_to_base(candidate):
                target = candidate/'Contents/Resources/app/extensions/hypeproof-chalk'
                shutil.rmtree(target); target.symlink_to(base_chalk[0], target_is_directory=True)
            root = Path(tmp)
            base_chalk.append(root/'installed.app/Contents/Resources/app/extensions/hypeproof-chalk')
            _app, base, state, original, _calls, _, error = self.prepare_mac_chalk(root, after_ditto=link_to_base)
            self.assertTrue((base_chalk[0]/'dist/extension.js').is_file(), 'base keeps its built-in Chalk')
            self.assertEqual(dev.file_manifest(base), original, 'base file manifest unchanged')
            self.assertIsInstance(error, RuntimeError)
            self.assertRegex(str(error), 'is a symlink')
            self.assertFalse((state/'HypeProof Studio Dev.app').exists(), 'no Dev app applied')
            self.assertEqual(list(state.glob('candidate-*')), [], 'candidate removed')
        # A parent folder that resolves into the base (not the target itself) is refused too.
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); base = root/'installed.app'; candidate = root/'candidate.app'
            (base/'Contents/Resources/app/extensions/hypeproof-chalk').mkdir(parents=True)
            (base/'Contents/Resources/app/extensions/hypeproof-chalk/package.json').write_text('{}', encoding='utf-8')
            (candidate/'Contents/Resources/app').mkdir(parents=True)
            (candidate/'Contents/Resources/app/extensions').symlink_to(base/'Contents/Resources/app/extensions', target_is_directory=True)
            original = dev.file_manifest(base)
            with self.assertRaisesRegex(RuntimeError, 'outside the Dev copy'):
                dev.remove_builtin_chalk(candidate, base)
            self.assertEqual(dev.file_manifest(base), original, 'base file manifest unchanged')

    def test_missing_checkout_is_a_note_by_default_and_a_failure_when_required(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, base, state, _old = self.prepared_fixture(Path(tmp))
            self.chalk_base(base)
            missing = Path(tmp)/'no-such-chalk'
            printed = []
            with patch.dict(os.environ, {'HPS_CHALK_CHECKOUT': str(missing)}), patch.object(dev, 'build', side_effect=self.stub_build), patch.object(dev, 'app_running', return_value=False), patch('builtins.print', side_effect=lambda *a, **k: printed.append(' '.join(map(str, a)))):
                dev.prepare(repo, base, state, 'local', False, 'auto')
            self.assertIn('NOTE: Chalk checkout not found; Dev app runs without the Chalk extension.', printed)
            self.assertIsNone(json.loads((state/'receipt.json').read_text(encoding='utf-8'))['chalk'])
            with patch.dict(os.environ, {'HPS_CHALK_CHECKOUT': str(missing)}), patch.object(dev, 'build', side_effect=self.stub_build), patch.object(dev, 'app_running', return_value=False), patch('builtins.print'):
                with self.assertRaisesRegex(RuntimeError, 'no Chalk checkout'):
                    dev.prepare(repo, base, state, 'local', False, 'on')

    def test_failed_vsix_build_fails_prepare_and_keeps_the_running_build(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, base, state, old = self.prepared_fixture(Path(tmp))
            self.chalk_base(base)
            chalk = self.chalk_fixture(Path(tmp))
            with patch.dict(os.environ, {'HPS_CHALK_CHECKOUT': str(chalk)}), patch.object(dev, 'build', side_effect=self.stub_build), patch.object(dev, 'run', side_effect=self.fake_run(npm_fails=True)), patch.object(dev, 'app_running', return_value=False), patch('builtins.print'):
                with self.assertRaisesRegex(RuntimeError, 'npm run vsix failed.*--no-chalk'):
                    dev.prepare(repo, base, state, 'local', False, 'auto')
            self.assertTrue((old/'marker.txt').is_file())
            self.assertFalse((state/'receipt.json').exists())

    def test_other_repository_is_not_a_chalk_checkout(self):
        with tempfile.TemporaryDirectory() as tmp:
            other = self.chalk_fixture(Path(tmp), origin='https://github.com/hypeproof/hypeproof-studio.git')
            with patch.dict(os.environ, {'HPS_CHALK_CHECKOUT': str(other)}):
                checkout, reason = dev.chalk_checkout(Path(tmp))
            self.assertIsNone(checkout)
            self.assertIn('is not a checkout of hypeproof/hypeproof-chalk', reason)

    def test_wrong_extension_name_is_not_a_chalk_checkout(self):
        with tempfile.TemporaryDirectory() as tmp:
            wrong = self.chalk_fixture(Path(tmp), name='hypeproof-chalk-fork')
            with patch.dict(os.environ, {'HPS_CHALK_CHECKOUT': str(wrong)}):
                checkout, reason = dev.chalk_checkout(Path(tmp))
            self.assertIsNone(checkout)
            self.assertIn('package.json is not hypeproof.hypeproof-chalk', reason)

    def test_flag_and_environment_must_agree(self):
        with patch.dict(os.environ, {'HPS_DEV_CHALK': '0'}):
            self.assertEqual(dev.chalk_mode(True, False), 'on')
        with patch.dict(os.environ, {'HPS_DEV_CHALK': '1'}):
            self.assertEqual(dev.chalk_mode(False, True), 'off')
        with patch.dict(os.environ, {'HPS_DEV_CHALK': 'yes'}):
            with self.assertRaisesRegex(ValueError, 'HPS_DEV_CHALK must be 0 or 1'):
                dev.chalk_mode(False, False)
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(dev.chalk_mode(False, False), 'auto')
            with self.assertRaisesRegex(ValueError, 'only one'):
                dev.chalk_mode(True, True)

    def test_official_build_scripts_never_mention_chalk(self):
        root = Path(__file__).resolve().parents[1]
        for relative in ['scripts/inject-builtin-extensions.sh', 'scripts/apply-product-overrides.sh']:
            self.assertNotIn('chalk', (root/relative).read_text(encoding='utf-8').lower(), relative)

    def test_cli_gets_isolated_extensions_and_user_data_folders(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, base, state, _old = self.prepared_fixture(Path(tmp))
            self.chalk_base(base)
            chalk = self.chalk_fixture(Path(tmp))
            calls = []
            with patch.dict(os.environ, {'HPS_CHALK_CHECKOUT': str(chalk)}), patch.object(dev, 'build', side_effect=self.stub_build), patch.object(dev, 'run', side_effect=self.fake_run(calls=calls)), patch.object(dev, 'app_running', return_value=False), patch('builtins.print'):
                dev.prepare(repo, base, state, 'local', False, 'auto')
            install = next(c for c in calls if '--install-extension' in c)
            self.assertIn('--extensions-dir=' + str(state/'extensions'), install)
            self.assertIn('--user-data-dir=' + str(state/'user-data'), install)
            self.assertTrue((state/'user-data').is_dir())

    def test_checks_run_before_studio_build_and_failure_stops_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, base, state, _old = self.prepared_fixture(Path(tmp))
            self.chalk_base(base)
            order = []
            with patch.dict(os.environ, {'HPS_CHALK_CHECKOUT': str(Path(tmp)/'missing')}), patch.object(dev, 'build', side_effect=lambda *a: order.append('build') or self.stub_build(*a)), patch.object(dev, 'app_running', return_value=False), patch('builtins.print', side_effect=lambda *a, **k: order.append('print:' + ' '.join(map(str, a)))):
                dev.prepare(repo, base, state, 'local', False, 'auto')
            note = next(i for i, v in enumerate(order) if v.startswith('print:NOTE: Chalk checkout not found'))
            self.assertLess(note, order.index('build'))
            chalk = self.chalk_fixture(Path(tmp))
            build = patch.object(dev, 'build', side_effect=self.stub_build)
            with patch.dict(os.environ, {'HPS_CHALK_CHECKOUT': str(chalk)}), build as built, patch.object(dev, 'run', side_effect=self.fake_run(npm_fails=True)), patch.object(dev, 'app_running', return_value=False), patch('builtins.print'):
                with self.assertRaises(RuntimeError):
                    dev.prepare(repo, base, state, 'local', False, 'auto')
            built.assert_not_called()

    def test_off_uninstalls_through_the_installed_cli(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, base, state, old = self.prepared_fixture(Path(tmp))
            cli = old/'bin/hypeproof-studio.cmd'; cli.parent.mkdir(parents=True); cli.write_text('@echo off', encoding='utf-8')
            installed = state/'extensions/hypeproof.hypeproof-chalk-0.1.0'; installed.mkdir(parents=True)
            calls = []
            with patch.object(dev, 'build', side_effect=self.stub_build), patch.object(dev, 'run', side_effect=self.fake_run(calls=calls)), patch.object(dev, 'app_running', return_value=False), patch('builtins.print'):
                dev.prepare(repo, base, state, 'local', False, 'off')
            uninstall = next(c for c in calls if '--uninstall-extension' in c)
            self.assertIn('hypeproof.hypeproof-chalk', uninstall)
            self.assertIn('--user-data-dir=' + str(state/'user-data'), uninstall)
            self.assertFalse(installed.exists())

    def test_engine_rule_matches_the_cases_that_chalk_needs(self):
        self.assertFalse(dev.engine_satisfied('^1.116.0', '2026.1103.0'))
        self.assertTrue(dev.engine_satisfied('>=1.116.0', '2026.1103.0'))
        self.assertFalse(dev.engine_satisfied('>=1.116.0', '1.115.0'))
        self.assertTrue(dev.engine_satisfied('^1.116.0', '1.120.0'))
        self.assertTrue(dev.engine_satisfied('1.116.0', '1.116.0'))
        with self.assertRaisesRegex(ValueError, 'unsupported engines.vscode range'):
            dev.engine_satisfied('~1.116.0', '1.116.0')
        with self.assertRaisesRegex(ValueError, 'unsupported engines.vscode range'):
            dev.engine_satisfied('^0.4.0', '0.4.1')

    def test_prepare_refuses_chalk_before_install_when_app_version_is_outside_the_engine(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, base, state, _old = self.prepared_fixture(Path(tmp))
            self.chalk_base(base)
            (base/'resources/app/product.json').write_text(json.dumps({'nameShort': 'HypeProof Studio', 'version': '2026.1103.0'}), encoding='utf-8')
            chalk = self.chalk_fixture(Path(tmp), engines='^1.116.0')
            calls = []
            with patch.dict(os.environ, {'HPS_CHALK_CHECKOUT': str(chalk)}), patch.object(dev, 'build', side_effect=self.stub_build), patch.object(dev, 'run', side_effect=self.fake_run(calls=calls)), patch.object(dev, 'app_running', return_value=False), patch('builtins.print'):
                with self.assertRaises(RuntimeError) as caught:
                    dev.prepare(repo, base, state, 'local', False, 'auto')
            message = str(caught.exception)
            self.assertIn("requires VS Code '^1.116.0'", message)
            self.assertIn("'2026.1103.0'", message)
            self.assertIn('--no-chalk', message)
            self.assertFalse(any('--install-extension' in call for call in calls))
            self.assertFalse((state/'extensions/hypeproof.hypeproof-chalk-0.1.0').exists())

    def test_prepare_installs_chalk_when_the_app_version_satisfies_the_engine(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, base, state, _old = self.prepared_fixture(Path(tmp))
            self.chalk_base(base)
            (base/'resources/app/product.json').write_text(json.dumps({'nameShort': 'HypeProof Studio', 'version': '2026.1103.0'}), encoding='utf-8')
            chalk = self.chalk_fixture(Path(tmp), engines='>=1.116.0')
            calls = []
            with patch.dict(os.environ, {'HPS_CHALK_CHECKOUT': str(chalk)}), patch.object(dev, 'build', side_effect=self.stub_build), patch.object(dev, 'run', side_effect=self.fake_run(calls=calls)), patch.object(dev, 'app_running', return_value=False), patch('builtins.print'):
                dev.prepare(repo, base, state, 'local', False, 'auto')
            self.assertTrue(any('--install-extension' in call for call in calls))
            self.assertTrue((state/'extensions/hypeproof.hypeproof-chalk-0.1.0/package.json').is_file())

    def test_workspace_trust_key_is_added_only_when_asked(self):
        KEY = 'security.workspace.trust.enabled'
        plain = dev.settings_for({'kept': 1}, 'local', 'main')
        self.assertNotIn(KEY, plain)
        trusted = dev.settings_for({'kept': 1}, 'local', 'main', no_workspace_trust=True)
        self.assertIs(trusted[KEY], False)
        self.assertEqual({k: v for k, v in trusted.items() if k != KEY}, plain)

    def test_a_value_from_an_earlier_review_run_is_removed_by_a_plain_run(self):
        KEY = 'security.workspace.trust.enabled'
        earlier = {KEY: False, 'kept': 1}
        self.assertNotIn(KEY, dev.settings_for(earlier, 'local', 'main'))
        self.assertEqual(earlier[KEY], False)

    def test_prepare_writes_the_trust_setting_only_for_the_review_run(self):
        KEY = 'security.workspace.trust.enabled'
        for asked, expected in [(True, False), (False, None)]:
            with tempfile.TemporaryDirectory() as tmp:
                repo, base, state, _old = self.prepared_fixture(Path(tmp))
                with patch.object(dev, 'build', side_effect=self.stub_build), patch.object(dev, 'app_running', return_value=False), patch('builtins.print'):
                    dev.prepare(repo, base, state, 'local', False, 'off', asked)
                written = json.loads((state/'user-data/User/settings.json').read_text(encoding='utf-8'))
                self.assertEqual(written.get(KEY), expected, f'no_workspace_trust={asked}')


class WatchTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name).resolve() / 'repo'
        self.state = self.repo.parent / 'state'
        self.state.mkdir()
        self.ext = self.repo / 'extensions/hypeproof-chat'
        for root in (self.ext, self.ext / 'webview-ui'):
            (root / 'src').mkdir(parents=True)
            (root / 'package.json').write_text('{}')
        (self.ext / 'webview-ui/vite.config.ts').touch()
        self.file = self.ext / 'src/main.ts'
        self.file.write_text('first')

    def test_atomic_replace_preserving_timestamp_and_size_is_detected(self):
        before = dev.stamp(self.repo)
        other = self.file.with_suffix('.new')
        other.write_text('other')
        old = self.file.stat()
        os.utime(other, ns=(old.st_atime_ns, old.st_mtime_ns))
        other.replace(self.file)
        self.assertNotEqual(before, dev.stamp(self.repo))

    def test_only_one_watch_owner_but_build_lock_is_independent(self):
        with dev.locked(self.state, watch=True):
            with dev.locked(self.state):
                pass
            with self.assertRaisesRegex(RuntimeError, 'watch'):
                with dev.locked(self.state, watch=True):
                    self.fail('a second watch owner started')
        with dev.locked(self.state, watch=True):
            pass

    def test_unchanged_signals_skip_work_and_a_rename_race_recovers(self):
        def signals():
            yield
            yield
            manifest = self.ext / 'package.json'
            manifest.unlink()
            yield
            manifest.write_text('{"changed":true}')
            yield
            yield
        with patch.object(dev, 'source_checks', return_value=signals()), patch.object(dev, 'build') as build:
            dev.watch(self.repo, self.state)
        self.assertEqual(build.call_count, 2)

    def test_deleting_and_recreating_a_source_both_trigger_builds(self):
        def signals():
            yield
            self.file.unlink()
            yield
            self.file.write_text('returned')
            yield
        with patch.object(dev, 'source_checks', return_value=signals()), patch.object(dev, 'build') as build:
            dev.watch(self.repo, self.state)
        self.assertEqual(build.call_count, 3)

    def test_source_only_checkout_keeps_compatibility(self):
        with patch.object(dev.time, 'sleep') as pause, dev.closing(dev.source_checks(self.repo)) as checks:
            next(checks)
            next(checks)
            pause.assert_called_once_with(1)

    def test_stale_or_linked_artifact_is_never_invoked(self):
        crate = self.repo / 'scripts/studio-source-watch'
        (crate / 'src').mkdir(parents=True)
        for name in ('Cargo.lock', 'Cargo.toml', 'src/main.rs'):
            (crate / name).touch()
        exe = crate / 'target/release' / ('studio-source-watch.exe' if os.name == 'nt' else 'studio-source-watch')
        exe.parent.mkdir(parents=True)
        exe.touch()
        os.utime(exe, (1, 1))
        with patch.object(dev.subprocess, 'Popen', side_effect=AssertionError('stale executable')):
            self.assertIsNone(dev.source_watcher(self.repo))
            if os.name != 'nt':
                exe.unlink()
                exe.symlink_to(self.file)
                self.assertIsNone(dev.source_watcher(self.repo))

    def test_closed_helper_falls_back_without_restart_loop(self):
        # Drop the notification pipe before the process exits.
        helper = 'import os, sys; os.close(1); sys.stdin.buffer.read()'
        child = subprocess.Popen([sys.executable, '-c', helper], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        # Popen.wait also uses time.sleep while reaping the child.
        # Observe the poll interval without replacing subprocess's clock.
        with patch.object(dev, 'source_watcher', return_value=child) as start, \
                patch.object(dev, 'time', wraps=dev.time) as clock:
            clock.sleep.return_value = None
            with dev.closing(dev.source_checks(self.repo)) as checks:
                next(checks)
                next(checks)
            self.assertEqual(start.call_count, 1)
            clock.sleep.assert_called_once_with(1)
        self.assertIsNotNone(child.poll())

    def test_native_events_and_parent_pipe_lifetime(self):
        import queue
        import threading
        crate = self.repo / 'scripts/studio-source-watch'
        src = dev.REPO / 'scripts/studio-source-watch'
        binary = Path('target/release') / ('studio-source-watch.exe' if os.name == 'nt' else 'studio-source-watch')
        if not (src / binary).is_file():
            self.skipTest('run the locked release build to exercise the native helper')
        for item in ('Cargo.lock', 'Cargo.toml', 'src/main.rs', binary):
            (crate / item).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(src / item, crate / item)
        child = dev.source_watcher(self.repo)
        self.assertIsNotNone(child)
        events = queue.Queue()
        with child:
            def read():
                for line in child.stdout:
                    events.put(line)
            reader = threading.Thread(target=read, daemon=True)
            reader.start()
            try:
                self.assertEqual(events.get(timeout=5), b'ready\n')
                ignored = self.ext / 'node_modules'
                ignored.mkdir()
                (ignored / 'unused.js').write_text('ignored')
                with self.assertRaises(queue.Empty):
                    events.get(timeout=1)
                for i in range(20):
                    self.file.write_text(str(i))
                self.assertEqual(events.get(timeout=5), b'check\n')
                with self.assertRaises(queue.Empty):
                    events.get(timeout=0.6)
                temp = self.ext / 'new'
                temp.write_text('replacement')
                temp.replace(self.ext / 'webview-ui/package.json')
                self.assertEqual(events.get(timeout=5), b'check\n')
                child.stdin.close()
                self.assertEqual(child.wait(timeout=3), 0)
            finally:
                if child.poll() is None:
                    child.kill()
                    child.wait()
                reader.join(timeout=2)


if __name__=='__main__': unittest.main()
