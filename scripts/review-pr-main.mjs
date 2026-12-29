// review-pr.sh --ops helpers (#5378): is this module the script node was asked to run?
//
// Node loads the main module from its real path, so `import.meta.url` names the target of any symlink,
// while `process.argv[1]` keeps the path as typed. A worktree under a symlinked directory (macOS /var is
// /private/var) made the plain comparison false: the helper exited 0 and did nothing. Compare both
// sides after realpath.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function isMainModule(moduleUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  const real = (p) => { try { return realpathSync(p); } catch { return p; } };
  return real(argv1) === real(fileURLToPath(moduleUrl));
}
