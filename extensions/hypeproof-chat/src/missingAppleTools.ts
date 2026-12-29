// On a Mac without Apple's command line developer tools, /usr/bin/git, python3, make, clang and swift are only
// placeholders: calling one opens the system window "'git' requires the command line developer tools. Install now?".
// The coach's CLI looks for git at the start of a turn, so that window came with every question, behind Studio, and
// again for each of these commands the coach ran (seen on a clean macOS 15.7.7).
//
// The coach then finds stand-ins first: a stand-in runs a real tool of that name from elsewhere on PATH if there is
// one, else it says "git: not installed on this Mac" and ends with 127. Nothing changes when the tools are there, or on
// Windows and Linux. Asked before every turn, so installing the tools takes effect with the next question.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

/** The commands seen to open the window. */
export const APPLE_TOOLS = ["git", "python3", "make", "clang", "swift"] as const;
const FOLDER = "no-apple-tools";

// Other stand-in folders are passed over too, so that two of them can never call each other.
const STAND_IN = `#!/bin/sh
name=\${0##*/}
IFS=:
for dir in $PATH; do
  case $dir in ''|/usr/bin|*/${FOLDER}) continue ;; esac
  if [ -f "$dir/$name" ] && [ -x "$dir/$name" ]; then unset IFS; exec "$dir/$name" "$@"; fi
done
echo "$name: not installed on this Mac" >&2
exit 127
`;

export interface AppleToolsDeps {
  platform: string;
  /** Is this path a file that can be run? */
  runnable(file: string): boolean;
  /** The developer folder `xcode-select -p` names, or null. Asking opens no window. */
  developerDir(): string | null;
}

const host = (): AppleToolsDeps => ({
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
});

/** The tools that would only open the window: Apple's placeholder is the first of that name on this PATH. */
export function placeholderTools(env: NodeJS.ProcessEnv, deps: AppleToolsDeps = host()): string[] {
  if (deps.platform !== "darwin") return [];
  const dirs = (env.PATH ?? "").split(":").filter(Boolean);
  const tools = APPLE_TOOLS.filter((tool) => dirs.map((dir) => path.posix.join(dir, tool)).find((file) => deps.runnable(file)) === `/usr/bin/${tool}`);
  return tools.length && deps.developerDir() === null ? tools : [];
}

/** The environment for the coach's CLI. The same object unless a tool would open that window. `root` belongs to the coach. */
export function envWithoutToolsWindow(env: NodeJS.ProcessEnv, root: string, deps: AppleToolsDeps = host()): NodeJS.ProcessEnv {
  const tools = placeholderTools(env, deps);
  if (!tools.length) return env;
  const dir = path.join(root, FOLDER), envFile = path.join(root, `${FOLDER}.sh`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (const tool of tools) {
      fs.writeFileSync(path.join(dir, tool), STAND_IN, { mode: 0o755 });
      fs.chmodSync(path.join(dir, tool), 0o755);
    }
    // The login shell of a command puts /usr/bin in front again. The CLI reads this file before each command.
    fs.writeFileSync(envFile, `export PATH='${dir.replaceAll("'", "'\\''")}':"$PATH"\n`);
  } catch (err) {
    // Without the files the turn still works; only the window comes back.
    console.warn(`[coach] could not write ${dir}:`, err);
    return env;
  }
  return { ...env, PATH: `${dir}:${env.PATH}`, CLAUDE_ENV_FILE: env.CLAUDE_ENV_FILE || envFile };
}
