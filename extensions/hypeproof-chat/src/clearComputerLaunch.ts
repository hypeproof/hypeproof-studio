// REQ-STUDIO-CLEAR-CLASS-COMPUTER: starts the clearing program (clearComputerHelper.ts) with Studio's own runtime.
//
// On Windows a program started by the extension host inherits the host's open files (its log files are opened as
// inheritable), and a folder with an open file cannot be moved: the clearing program would hold the very folder it has
// to clear (measured 2026-12-25 on Windows Server 2022 and 2025: held for as long as the program ran, free one second
// after Studio's end without it). So there Windows itself starts it: PowerShell's Start-Process goes through the shell,
// which hands on no open files.
import * as cp from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ClearJob } from './clearComputerHelper.ts';

export const CLEAR_ARGUMENT = '--clear-class-computer';
const START = 'Start-Process -FilePath $env:HPS_CLEAR_EXE -ArgumentList $env:HPS_CLEAR_ARGS -WorkingDirectory $env:HPS_CLEAR_DIR -WindowStyle Hidden';

export interface ClearLaunch { command: string; args: string[]; env: Record<string, string> }
/** What to start, for this platform. `exe`: Studio's program file; `script`: the bundled clearing program. */
export function clearLaunch(exe: string, script: string, jobFile: string, inherited: Record<string, string | undefined>, platform: NodeJS.Platform = process.platform): ClearLaunch {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(inherited)) if (value !== undefined && !/^(ELECTRON_|VSCODE_|HPS_CLEAR_)/i.test(key)) env[key] = value;
  env.ELECTRON_RUN_AS_NODE = '1';
  if (platform !== 'win32') return { command: exe, args: [script, CLEAR_ARGUMENT, jobFile], env };
  // Windows paths hold no double quote, so quoting is enough. The values travel as variables: nothing to escape.
  Object.assign(env, { HPS_CLEAR_EXE: exe, HPS_CLEAR_ARGS: `"${script}" ${CLEAR_ARGUMENT} "${jobFile}"`, HPS_CLEAR_DIR: path.win32.dirname(jobFile) });
  const root = inherited.SystemRoot ?? inherited.SYSTEMROOT ?? 'C:\\Windows';
  return { command: path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', START], env };
}

/**
 * Start the clearing program and wait until it says that it has the job. Studio may quit only when this returns a
 * process id; `undefined` means that nothing was started, or nothing that will act (the job file is gone).
 */
export async function startClearing(exe: string, script: string, job: ClearJob, waitMs = 20_000): Promise<number | undefined> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-clear-')), file = path.join(dir, 'job.json');
  fs.writeFileSync(file, JSON.stringify(job), { mode: 0o600 });
  const start = clearLaunch(exe, script, file, process.env);
  let failed = false;
  const child = cp.spawn(start.command, start.args, { detached: process.platform !== 'win32', stdio: 'ignore', cwd: dir, env: start.env, windowsHide: true });
  child.on('error', () => { failed = true; });
  child.unref();
  const end = Date.now() + waitMs;
  while (!failed && Date.now() < end) {
    try { const pid = Number(fs.readFileSync(`${file}.ready`, 'utf8')); if (Number.isSafeInteger(pid) && pid > 0) return pid; } catch { /* not yet */ }
    await new Promise(r => setTimeout(r, 100));
  }
  // Take the job back, so that a program that starts late finds nothing to do.
  try { fs.unlinkSync(file); } catch {
    // It took the job this very moment: then it does act, and says so shortly.
    for (let i = 0; i < 50 && !failed; i++) { try { const pid = Number(fs.readFileSync(`${file}.ready`, 'utf8')); if (pid > 0) return pid; } catch { /* not yet */ } await new Promise(r => setTimeout(r, 100)); }
    return undefined;
  }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* an empty folder in the temp folder */ }
  return undefined;
}
