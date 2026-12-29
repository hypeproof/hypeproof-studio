// On a Mac without Apple's command line developer tools `/usr/bin/git` is only a placeholder: calling it opens the
// system window "'git' requires the command line developer tools. Install now?". The coach's CLI looks for git at the
// start of a turn, so that window came with every question, behind Studio (seen on a clean macOS 15.7.7).
//
// The coach then gets a `git` of its own first on PATH that says "not installed" and ends with 127, as on a computer
// without git. Nothing changes when the tools are there, when another git (Homebrew, …) comes first on PATH, or on
// Windows and Linux. Asked before every turn, so installing the tools takes effect with the next question.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

export const APPLE_GIT = "/usr/bin/git";
const QUIET_GIT = '#!/bin/sh\necho "git: not installed on this Mac" >&2\nexit 127\n';

export interface QuietGitDeps {
  platform: string;
  /** Is this path a file that can be run? */
  runnable(file: string): boolean;
  /** The developer folder `xcode-select -p` names, or null. Asking opens no window. */
  developerDir(): string | null;
}

const host: QuietGitDeps = {
  platform: process.platform,
  runnable: (file) => {
    try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; }
  },
  developerDir: () => {
    try {
      const dir = execFileSync("/usr/bin/xcode-select", ["-p"], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }).trim();
      return dir && fs.existsSync(dir) ? dir : null;
    } catch { return null; }
  },
};

/** Would `git` on this PATH only open the window that offers the developer tools? */
export function gitWouldAskToInstall(env: NodeJS.ProcessEnv, deps: QuietGitDeps = host): boolean {
  if (deps.platform !== "darwin") return false;
  const first = (env.PATH ?? "").split(":").filter(Boolean).map((dir) => path.posix.join(dir, "git")).find((file) => deps.runnable(file));
  return first === APPLE_GIT && deps.developerDir() === null;
}

/** The environment for the coach's CLI. The same object unless git would open that window. `dir` belongs to the coach. */
export function envWithQuietGit(env: NodeJS.ProcessEnv, dir: string, deps: QuietGitDeps = host): NodeJS.ProcessEnv {
  if (!gitWouldAskToInstall(env, deps)) return env;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "git"), QUIET_GIT, { mode: 0o755 });
    fs.chmodSync(path.join(dir, "git"), 0o755);
  } catch (err) {
    // Without the file the turn still works; only the window comes back.
    console.warn(`[coach] could not write ${dir}:`, err);
    return env;
  }
  return { ...env, PATH: `${dir}:${env.PATH}` };
}
