import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { renderInstallerScript } from '../src/updateCheckerHelpers.ts';

// Run the shipped bash installer on disposable directories. Apple security tools
// are stubbed at the command boundary; this is not signed-app/device acceptance.
// Native Windows Node cannot execute /bin/bash or the POSIX paths used here.
// Its installer is covered separately by update-windows-wrapper.smoke.mjs.
if (process.platform === 'win32') {
  console.log('NOT RUN: macOS/POSIX installer fixture requires macOS or Linux; Windows uses the PowerShell wrapper fixture');
} else {
  const root = mkdtempSync(join(tmpdir(), 'hps-installer-'));
  try {
    for (const scenario of ['success', 'quit-success', 'quit-install-fails', 'running', 'reopened', 'backup-fails', 'install-fails', 'stage-fails', 'wrong-bundle', 'unsigned', 'wrong-team', 'wrong-signing-id', 'bad-notarization', 'non-notarized', 'assessment-disabled', 'spoofed-authority', 'stage-tampered']) {
      const dir = join(root, scenario);
      const bin = join(dir, 'bin');
      mkdirSync(bin, { recursive: true });
      const oldAppPath = join(dir, "Studio 한글 ' $test.app");
      // #5430: the download sits in its own temp folder, removed after a successful install. quit-success names
      // the folder outside the hps-update-* pattern, so the script's own guard must keep it.
      const cleanupDir = join(dir, scenario === 'quit-success' ? 'not-a-download' : 'hps-update-0.1.51-fixture');
      const newAppPath = join(cleanupDir, 'download.app');
      for (const [app, marker] of [[oldAppPath, 'old'], [newAppPath, 'new']]) {
        mkdirSync(join(app, 'Contents'), { recursive: true });
        const id = scenario === 'wrong-bundle' && marker === 'new' ? 'wrong.id' : 'ai.hypeproof.studio';
        writeFileSync(join(app, 'Contents', 'Info.plist'), `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string></dict></plist>`);
        writeFileSync(join(app, 'marker'), marker);
        const packageDir = join(app, 'Contents', 'Resources', 'app', 'extensions', 'hypeproof-chat');
        mkdirSync(packageDir, { recursive: true });
        writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ version: marker === 'old' ? '0.1.50' : '0.1.51' }));
      }
      const commands = {
        // reopened: closed at the first look, open again once the new app has been copied beside it.
        pgrep: '[ "$SCENARIO" = running ] && exit 0\n[ "$SCENARIO" = reopened ] && ls -d "$(dirname "$OLD_TARGET")"/.hps-update.*/next.app >/dev/null 2>&1',
        sleep: 'exit 0',
        // #3210: record what the relaunch would inherit from the extension host.
        open: 'printf "%s|%s|%s|%s\\n" "$1" "${ELECTRON_RUN_AS_NODE-unset}" "${VSCODE_PID-unset}" "${VSCODE_ESM_ENTRYPOINT-unset}" >> "$OPEN_LOG"',
        xattr: 'echo unexpected-quarantine-bypass >> "$OPEN_LOG"; exit 1',
        PlistBuddy: `exec python3 -c 'import plistlib,sys; print(plistlib.load(open(sys.argv[1], "rb"))["CFBundleIdentifier"])' "$3"`,
        codesign: `
app="\${!#}"
printf '%s\\n' "$*" >> "$VERIFY_LOG"
[[ "$*" == *'--verify'* && "$*" == *'--strict'* && "$*" == *'--all-architectures'* ]] || exit 20
[[ "$SCENARIO" != unsigned ]] || exit 1
[[ "$(cat "$app/marker")" != tampered ]] || exit 1
if [[ "$*" == *'-R='* ]]; then
  [[ "$*" == *'identifier "ai.hypeproof.studio"'* && "$*" == *'anchor apple generic'* && "$*" == *'certificate 1[field.1.2.840.113635.100.6.2.6] exists'* && "$*" == *'certificate leaf[field.1.2.840.113635.100.6.1.13] exists'* && "$*" == *'certificate leaf[subject.OU] = "RZBNT9ZB67"'* ]] || exit 21
  [[ "$SCENARIO" != wrong-team && "$SCENARIO" != wrong-signing-id ]] || exit 1
fi`,
        spctl: `
printf '%s\\n' "$*" >> "$VERIFY_LOG"
[[ "$SCENARIO" != bad-notarization ]] || exit 1
case "$SCENARIO" in non-notarized) echo 'source=Developer ID';; assessment-disabled) echo 'assessments disabled';; spoofed-authority) printf 'source=Notarized Developer ID\\nsource=Developer ID\\n';; *) echo 'source=Notarized Developer ID';; esac`,
        ditto: '[ "$SCENARIO" != stage-fails ] || exit 1\ncp -a "$1" "$2" || exit 1\nif [[ "$SCENARIO" = stage-tampered ]]; then echo tampered > "$2/marker"; fi',
        mv: '[ "$SCENARIO" != backup-fails ] || [ "$1" != "$OLD_TARGET" ] || exit 1\nif [[ "$SCENARIO" = *install-fails ]]; then case "$1" in */next.app) exit 1;; esac; fi\nexec /bin/mv "$@"',
      };
      for (const [name, body] of Object.entries(commands)) writeFileSync(join(bin, name), '#!/bin/bash\n' + body + '\n', { mode: 0o755 });
      const script = join(dir, 'installer.sh');
      const rendered = renderInstallerScript({ newAppPath, oldAppPath, expectedBundleId: 'ai.hypeproof.studio', newVersion: '0.1.51', oldVersion: '0.1.50', logPath: join(dir, 'update.log'), relaunch: !scenario.startsWith('quit-'), cleanupDir });
      assert.ok(!rendered.includes('xattr'), 'no production quarantine bypass');
      // Replace only absolute Apple tool paths in this test copy; shipped code has no override.
      writeFileSync(script, rendered.replaceAll('/usr/libexec/PlistBuddy', join(bin, 'PlistBuddy')).replaceAll('/usr/bin/codesign', join(bin, 'codesign')).replaceAll('/usr/sbin/spctl', join(bin, 'spctl')));
      // The extension host's own variables, as runningboardd showed them on the failed relaunch (#3210).
      const hostEnv = { ELECTRON_RUN_AS_NODE: '1', VSCODE_PID: '4242', VSCODE_IPC_HOOK: '/tmp/x.sock', VSCODE_ESM_ENTRYPOINT: 'vs/workbench/api/node/extensionHostProcess', VSCODE_CRASH_REPORTER_PROCESS_TYPE: 'extensionHost' };
      const env = { ...process.env, ...hostEnv, PATH: `${bin}:${process.env.PATH}`, SCENARIO: scenario, OLD_TARGET: oldAppPath, OPEN_LOG: join(dir, 'open.log'), VERIFY_LOG: join(dir, 'verify.log') };
      const run = spawnSync('/bin/bash', [script], { env, encoding: 'utf8', timeout: 10_000 });
      assert.ifError(run.error); // Report spawn/timeout failures before reading a log that may not exist.
      const logPath = join(dir, 'update.log');
      const diagnostics = existsSync(logPath) ? readFileSync(logPath, 'utf8') : (run.stderr || run.stdout || 'Installer produced no log');
      assert.equal(run.status, ['success', 'quit-success'].includes(scenario) ? 0 : 1, `${scenario}: ${diagnostics}`);
      assert.equal(readFileSync(join(oldAppPath, 'marker'), 'utf8'), ['success', 'quit-success'].includes(scenario) ? 'new' : 'old', scenario);
      const versionPath = join(oldAppPath, 'Contents', 'Resources', 'app', 'extensions', 'hypeproof-chat', 'package.json');
      assert.equal(JSON.parse(readFileSync(versionPath, 'utf8')).version, ['success', 'quit-success'].includes(scenario) ? '0.1.51' : '0.1.50', 'next launch reads replaced manifest version, failures keep old version');
      if (['success', 'quit-success'].includes(scenario)) {
        const stage = readdirSync(dir).find(n => n.startsWith('.hps-update.'));
        assert.equal(readFileSync(join(dir, stage, 'previous.app', 'marker'), 'utf8'), 'old');
        assert.equal(existsSync(env.OPEN_LOG), scenario === 'success');
        if (scenario === 'success') assert.equal(readFileSync(env.OPEN_LOG, 'utf8'), `${oldAppPath}|unset|unset|unset\n`, '#3210: the relaunch inherits no ELECTRON_*/VSCODE_* variable');
      }
      if (scenario === 'reopened') {
        assert.match(diagnostics, /old app no longer running[\s\S]*Studio was opened again; old app unchanged/);
        assert.deepEqual(readdirSync(dir).filter(n => n.startsWith('.hps-update.')), [], 'the copied app is removed');
      }
      if (scenario === 'running' || scenario === 'reopened' || scenario.startsWith('quit-')) assert.equal(existsSync(env.OPEN_LOG), false);
      assert.equal(existsSync(cleanupDir), scenario !== 'success', `${scenario}: the download folder is removed only after a successful install, and only an hps-update-* folder`);
      console.log(`PASS bash swap/rollback fixture with mocked Apple tools: ${scenario}`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
}
