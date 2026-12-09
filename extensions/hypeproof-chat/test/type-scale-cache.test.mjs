// The type-scale smoke (type-scale.smoke.mjs) is fast because it parses each stylesheet once and
// matches selectors once per element chain; it is split into units that together check every case once.
//   node --experimental-strip-types --test test/type-scale-cache.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { UNIT_COUNT, casesOfUnit, compute, listTypeScaleCases, loadRules, loadReal, stats, typeOf } from "./type-scale.smoke.mjs";

// Recorded before the smoke was sped up and split (the same sweep, counted by the same entry point).
const BASELINE_COUNT = 10590;
const BASELINE_BY_KIND = { floor: 5616, step: 1652, type: 1422, prose: 21, header: 6, classroom: 1812, body: 12, positive: 3, negative: 23, "negative-type": 23 };
const BASELINE_DIGEST = "9c49c9b22479407e61b01b0578e30cc070a50e6f31f0253a107397b12a174030";

const digest = (cases) => createHash("sha256").update(cases.map((c) => [c.kind, c.label, c.chain, c.env, c.size, c.floor].join("\u0001")).join("\n")).digest("hex");
const countByKind = (cases) => Object.fromEntries(Object.entries(Object.groupBy(cases, (c) => c.kind)).map(([k, v]) => [k, v.length]));

const PERSONAL = (size) => ["body", "div#root", "div.tw-workspace", "section.tw-main", "div.tw-conversation", `div.hps-shell[data-chat-detail="personal"]${size === "base" ? "" : `[data-text-size="${size}"]`}`];
const ANSWER = ["div.hps-messages", "div.hps-msg.hps-msg-assistant", "div.hps-msg-body.hps-prose", "p"];
const ENV_WIDE = { w: 1280, h: 900, forced: false, reduce: false };
const ENV_NARROW = { w: 320, h: 480, forced: false, reduce: false };

// TC-0696
test("test_tc_0696_every_case_is_still_checked_and_the_count_is_the_baseline", () => {
  const cases = listTypeScaleCases();
  assert.deepEqual(countByKind(cases), BASELINE_BY_KIND, "cases per kind");
  assert.equal(cases.length, BASELINE_COUNT, "total cases");
  assert.equal(digest(cases), BASELINE_DIGEST, "the recorded (chain, viewport, size, floor) list");
  // Every learner text-size choice and the 14px floor are among the cases.
  for (const size of ["base", "large", "xlarge"]) assert.ok(cases.some((c) => c.size === size), `a case at text size ${size}`);
  assert.ok(cases.some((c) => c.kind === "floor" && c.floor === "14px"));
});

// TC-0697
test("test_tc_0697_cached_computation_equals_a_fresh_one_and_each_sheet_is_parsed_once", () => {
  const real = loadReal();
  const parsedBefore = stats.sheetsParsed;
  const rules = loadRules(real);
  const parsedFirst = stats.sheetsParsed;
  const again = loadRules(real);
  assert.equal(stats.sheetsParsed, parsedFirst, "loading the same stylesheets again parses nothing");
  assert.equal(parsedFirst - parsedBefore <= rules.sheets.length, true, "at most one parse per stylesheet");
  assert.deepEqual(again.map((r) => r.order), rules.map((r) => r.order));

  for (const size of ["base", "large", "xlarge"]) for (const env of [ENV_WIDE, ENV_NARROW]) {
    const descs = [...PERSONAL(size), ...ANSWER];
    assert.deepEqual(compute(rules, descs, env), compute(rules, descs, env, { uncached: true }), `font size at ${size}, ${env.w}px`);
    assert.deepEqual(typeOf(rules, descs, env), typeOf(rules, descs, env, { uncached: true }), `type scale at ${size}, ${env.w}px`);
  }
  assert.equal(compute(rules, [...PERSONAL("large"), ...ANSWER], ENV_WIDE).px, 18, "the answer paragraph is 16px + the large step");

  // Selectors are matched once per element chain: another size or viewport of a chain already seen matches nothing new.
  const fresh = [...PERSONAL("base"), "div.hps-messages", "div.hps-msg.hps-msg-user", "div.hps-msg-body", "span.cache-probe-once"];
  const matchesBefore = stats.selectorMatches;
  compute(rules, fresh, ENV_WIDE);
  const firstCost = stats.selectorMatches - matchesBefore;
  assert.ok(firstCost > 0, "a new chain is matched");
  compute(rules, fresh, ENV_NARROW);
  typeOf(rules, fresh, ENV_WIDE);
  assert.equal(stats.selectorMatches - matchesBefore, firstCost, "a second viewport and the type scale reuse the matches");
});

test("a changed stylesheet is not hidden by what an earlier text left in the cache", () => {
  const real = loadReal();
  const descs = [...PERSONAL("base"), ...ANSWER];
  const before = compute(loadRules(real), descs, ENV_WIDE).px;
  const mutated = { ...real, "chatDetails.css": `${real["chatDetails.css"]}\n.tw-workspace .hps-shell[data-chat-detail="personal"] .hps-msg-body p { font-size: 12px; }\n` };
  assert.equal(compute(loadRules(mutated), descs, ENV_WIDE).px, 12, "the added rule wins");
  assert.equal(compute(loadRules(real), descs, ENV_WIDE).px, before, "and the original text still gives the original size");
});

// TC-0698
test("test_tc_0698_the_units_together_cover_every_case_exactly_once", () => {
  const all = listTypeScaleCases();
  const seen = new Map();
  for (let unit = 1; unit <= UNIT_COUNT; unit++) {
    const mine = casesOfUnit(unit);
    assert.ok(mine.length > 0, `unit ${unit} has cases`);
    for (const c of mine) { assert.equal(seen.has(c.seq), false, `case ${c.seq} is in two units`); seen.set(c.seq, unit); }
  }
  assert.deepEqual([...seen.keys()].sort((a, b) => a - b), all.map((c) => c.seq), "no case is missing");
  assert.equal(seen.size, BASELINE_COUNT);

  // Every unit is a smoke file the chain runs.
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.match(pkg.scripts.test, /for f in test\/\*\.smoke\.mjs; do [^;]*\|\| exit 1; done/, "the chain runs every test/*.smoke.mjs and stops on a failure");
  for (const file of ["type-scale.smoke.mjs", "type-scale-size-controls.smoke.mjs", "type-scale-type-controls.smoke.mjs"]) assert.ok(existsSync(new URL(file, import.meta.url)), `${file} exists`);
  assert.equal(UNIT_COUNT, 3);
});
