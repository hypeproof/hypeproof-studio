// Smoke tests for the #306 minor-cohort safe-session policy (pure). vscode-free. Run:
//   node --experimental-strip-types test/safe-session-policy.smoke.mjs

import assert from "node:assert/strict";

const { minorSafePolicy, minorUrlAllowed, sessionForCohort } = await import("../src/safeSessionPolicy.ts");

// TC-0938
{
  const p = minorSafePolicy();
  assert.equal(p.partition, "persist:hp-safe");
  assert.equal(p.permission("camera"), "deny");
  assert.equal(p.downloadsBlocked, true);
  assert.equal(p.popupsBlocked, true);
  assert.equal(p.devtools, "off");
  console.log("✓ test_tc_0938_minor_policy_denies_camera_blocks_downloads_devtools_off");
}

// TC-0939
{
  const p = minorSafePolicy();
  for (const perm of ["microphone", "geolocation", "notifications"]) {
    assert.equal(p.permission(perm), "deny", perm);
  }
  assert.equal(p.permission("some-unknown-permission"), "deny");
  console.log("✓ test_tc_0939_minor_policy_denies_microphone_geolocation_notifications");
}

// TC-0940
{
  assert.equal(minorUrlAllowed("https://example.edu/a", ["example.edu"]), true);
  assert.equal(minorUrlAllowed("https://sub.example.edu/", ["example.edu"]), true);
  assert.equal(minorUrlAllowed("https://SUB.Example.EDU./", ["Example.EDU."]), true);
  console.log("✓ test_tc_0940_allowlist_admits_host_and_subdomain");
}

// TC-0941
{
  for (const u of ["https://example.edu.evil.com/", "javascript:alert(1)", "file:///etc/passwd", "data:text/html,hi", "", "not a url", null, undefined, 5]) {
    assert.equal(minorUrlAllowed(u, ["example.edu"]), false, String(u));
  }
  // a malformed stored list only narrows access
  assert.equal(minorUrlAllowed("https://example.edu/", ["", "   ", 7, null, "a/b", "evil.com@x"]), false);
  assert.equal(minorUrlAllowed("https://example.edu/", "example.edu"), false);
  // bare entry never admits file:/data:
  assert.equal(minorUrlAllowed("file://example.edu/x", ["example.edu"]), false);
  console.log("✓ test_tc_0941_foreign_hosts_bad_schemes_and_unparseable_input_are_denied");
}

// TC-0942
{
  assert.equal(sessionForCohort("minor"), "persist:hp-safe");
  assert.equal(sessionForCohort("adult"), "default");
  for (const v of ["weird", "", undefined, null, 3]) assert.equal(sessionForCohort(v), "persist:hp-safe", String(v));
  console.log("✓ test_tc_0942_session_per_cohort_unknown_fails_closed_to_safe");
}

// The real paths: a chat link click goes through routeExternalLink (chatPanelProvider), a browser
// download through downloadPolicy with the session chosen by sessionForCohort(cohortOfProfile(profile)).
const { routeExternalLink } = await import("../src/browserSafetyHelpers.ts");
const { downloadPolicy } = await import("../src/browserDownloads.ts");
const { cohortOfProfile, SAFE_PARTITION } = await import("../src/safeSessionPolicy.ts");
const fs = await import("node:fs");
const os = await import("node:os");
const path = await import("node:path");

{
  const safety = { safeSession: true, safeAllowlist: ["example.edu", "https://docs.example.net/guide"] };
  const opts = { enforceAllowlist: true, source: "chat" };
  assert.deepEqual(routeExternalLink("https://example.edu/a", safety, opts), { kind: "integrated", url: "https://example.edu/a" });
  assert.deepEqual(routeExternalLink("https://sub.example.edu/", safety, opts), { kind: "integrated", url: "https://sub.example.edu/" });
  assert.equal(routeExternalLink("https://example.edu.evil.com/", safety, opts).kind, "confirm");
  for (const u of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,hi", ""]) assert.deepEqual(routeExternalLink(u, safety, opts), { kind: "refuse" }, u);
  // scheme entries and loopback keep their existing routes
  assert.equal(routeExternalLink("https://docs.example.net/guide/x", safety, opts).kind, "integrated");
  assert.equal(routeExternalLink("https://docs.example.net/other", safety, opts).kind, "confirm");
  assert.equal(routeExternalLink("http://127.0.0.1:5173/", safety, opts).kind, "integrated");
  // a malformed list never admits the lookalike
  assert.equal(routeExternalLink("https://example.edu/", { safeSession: true, safeAllowlist: ["", "a/b", "evil.com@x"] }, opts).kind, "confirm");
  console.log("✓ test_minor_chat_link_route_uses_the_minor_url_verdict");
}

{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hp-safe-dl-"));
  const policyFor = (profile) => downloadPolicy({ profileKnown: !!profile, safeSession: sessionForCohort(cohortOfProfile(profile)) === SAFE_PARTITION, workspaceRoot: root });
  assert.deepEqual(policyFor({ minor_cohort: true, browser_session: { mode: "safe", allowlist: ["example.edu"] } }), { behavior: "deny", cause: "safe-session" });
  assert.equal(sessionForCohort(cohortOfProfile(null)), SAFE_PARTITION);
  assert.equal(policyFor(null).behavior, "deny");
  assert.equal(policyFor({ browser_session: { mode: "browse" } }).behavior, "allow");
  fs.rmSync(root, { recursive: true, force: true });
  console.log("✓ test_minor_seat_download_is_denied_and_unknown_cohort_picks_safe_session");
}
