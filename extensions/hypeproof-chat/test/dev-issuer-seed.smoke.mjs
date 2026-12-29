// #5347 — Dev instructor (issuer) token seed gate.
//
// review-pr.sh exports HPS_DEV_ISSUER_TOKEN_FILE for every provider. The seed used to require
// HPS_DEV_RUNTIME=1 (local CLI providers only), so a `--provider service` review opened on the
// learner seat. The gate must open for the Dev app on a loopback Service regardless of the coach
// runtime, and stay closed everywhere else. No token value is used or printed here.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { devIssuerSeedAllowed, DEV_APP_NAME } from "../src/devIssuerSeed.ts";
import { configureDistribution } from "../src/distribution.ts";

let n = 0;
let failed = 0;
const t = (name, fn) => {
  try { fn(); n++; console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
};

const LOCAL = "http://127.0.0.1:8787/v1";
const NO_RUNTIME = {};

console.log("=== positive: Dev app + loopback Service, any coach runtime ===");

t("Dev + 127.0.0.1 + HPS_DEV_RUNTIME unset (--provider service) → seed", () => {
  assert.equal(devIssuerSeedAllowed(DEV_APP_NAME, LOCAL, NO_RUNTIME), true);
});
t("Dev + localhost → seed", () => {
  assert.equal(devIssuerSeedAllowed(DEV_APP_NAME, "http://localhost:8787/v1", NO_RUNTIME), true);
});
t("Dev + [::1] → seed", () => {
  assert.equal(devIssuerSeedAllowed(DEV_APP_NAME, "http://[::1]:8787/v1", NO_RUNTIME), true);
});
t("Dev + local runtime on (--provider claude) → seed, as before", () => {
  const env = { HPS_DEV_RUNTIME: "1", HPS_DEV_PROVIDER: "claude", HPS_DEV_EXECUTABLE: "/usr/local/bin/claude", HPS_DEV_MODEL: "sonnet" };
  assert.equal(devIssuerSeedAllowed(DEV_APP_NAME, LOCAL, env), true);
});

console.log("\n=== negative controls ===");

t("release and other app names → no seed", () => {
  for (const name of ["HypeProof Studio", "VSCodium", "Visual Studio Code", "", "hypeproof studio dev"]) {
    assert.equal(devIssuerSeedAllowed(name, LOCAL, NO_RUNTIME), false, `app name "${name}"`);
  }
});
t("Mac App Store build → no seed", () => {
  configureDistribution("mas");
  try { assert.equal(devIssuerSeedAllowed(DEV_APP_NAME, LOCAL, NO_RUNTIME), false); }
  finally { configureDistribution("direct"); }
});
t("remote https proxy (production Service) → no seed, no throw", () => {
  assert.equal(devIssuerSeedAllowed(DEV_APP_NAME, "https://api.hypeproof-ai.xyz/v1", NO_RUNTIME), false);
});
t("https on loopback → no seed (http only)", () => {
  assert.equal(devIssuerSeedAllowed(DEV_APP_NAME, "https://127.0.0.1:8787/v1", NO_RUNTIME), false);
});
t("remote http host → no seed", () => {
  for (const url of ["http://example.com:8787/v1", "http://127.0.0.1.example.com/v1", "http://10.0.0.5:8787/v1"]) {
    assert.equal(devIssuerSeedAllowed(DEV_APP_NAME, url, NO_RUNTIME), false, url);
  }
});
t("credentials in URL → no seed", () => {
  assert.equal(devIssuerSeedAllowed(DEV_APP_NAME, "http://user:pw@127.0.0.1:8787/v1", NO_RUNTIME), false);
  assert.equal(devIssuerSeedAllowed(DEV_APP_NAME, "http://user@127.0.0.1:8787/v1", NO_RUNTIME), false);
});
t("HPS_TEST_E2E set → no seed", () => {
  assert.equal(devIssuerSeedAllowed(DEV_APP_NAME, LOCAL, { HPS_TEST_E2E: "1" }), false);
});
t("URL that does not parse → no seed, no throw", () => {
  for (const url of ["", "not a url", "127.0.0.1:8787"]) {
    assert.equal(devIssuerSeedAllowed(DEV_APP_NAME, url, NO_RUNTIME), false, JSON.stringify(url));
  }
});

console.log("\n=== static: activation seed goes through the gate ===");

t("extension.ts seeds the issuer slot only behind devIssuerSeedAllowed", () => {
  const ext = readFileSync(new URL("../src/extension.ts", import.meta.url), "utf8");
  const gate = ext.indexOf("if (devIssuerSeedAllowed(vscode.env.appName, _devProxyUrl))");
  assert.ok(gate > 0, "gate call present");
  const seed = ext.indexOf("storeDevSeed(context.secrets, ISSUER_TOKEN_KEY, t)");
  assert.ok(seed > gate, "issuer seed follows the gate");
  assert.ok(ext.indexOf("HPS_DEV_ISSUER_TOKEN_FILE") > gate, "token file is read only after the gate");
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log(`\n${n} dev issuer seed checks passed`);
