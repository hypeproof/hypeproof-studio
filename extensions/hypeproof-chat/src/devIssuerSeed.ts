/**
 * Dev-only instructor (issuer) token seed gate (#5347). Pure: no VS Code API.
 *
 * `scripts/review-pr.sh` writes a local instructor token to a file and exports
 * `HPS_DEV_ISSUER_TOKEN_FILE`; activation stores it so the Dev app opens on the instructor seat.
 * The gate used to be `localRuntimeConfig(...) !== null`, which also requires `HPS_DEV_RUNTIME=1`.
 * `studio-dev.py` sets that only for the local CLI providers, so a `--provider service` review
 * skipped the seed and opened on the learner seat. The seed does not depend on the coach runtime:
 * it needs only the Dev app talking to a loopback Service.
 *
 * Closed for: any other app name, the Mac App Store build, e2e runs (`HPS_TEST_E2E`), a non-http
 * or non-loopback proxy URL, a URL with credentials, and a URL that does not parse.
 */
import { masDistribution } from "./distribution.ts";

export const DEV_APP_NAME = "HypeProof Studio Dev";

const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

export function devIssuerSeedAllowed(
  appName: string,
  proxyUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (masDistribution()) return false;
  if (appName !== DEV_APP_NAME) return false;
  if (env.HPS_TEST_E2E) return false;
  let u: URL;
  try { u = new URL(proxyUrl); } catch { return false; }
  return u.protocol === "http:" && LOOPBACK_HOSTS.includes(u.hostname) && !u.username && !u.password;
}
