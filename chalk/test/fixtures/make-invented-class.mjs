// Makes invented-class.json: a class that never took place, for the board tests.
//
// Everything in it is invented: the class code DEMO01 holds characters that real
// class codes never use, the date is a stand-in, and every call time and duration
// comes from a random generator with a fixed seed. Only the size and the situations
// are chosen: 15 seats on the list, 13 that ever called, 2,928 calls, and one seat of
// each kind the board has to tell apart (stuck, quiet, left early, never connected).
//
// Same seed, same file. board-threshold.test.mjs builds the class again and compares.
//
// Run: node chalk/test/fixtures/make-invented-class.mjs   (writes the file beside it)

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SEED = 1;
const TOTAL_CALLS = 2928;
const LAST_SEC = 13_500;

// The two moments the tests look at, in seconds after the start.
export const STUCK_AT_SEC = 8_640;
export const QUIET_AT_SEC = 9_000;

/** mulberry32: whole-number steps only, so every machine gets the same numbers. */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeInventedClass() {
  const rnd = random(SEED);
  const between = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
  const seat = (n) => `KW34-DEMO01-${String(n).padStart(2, "0")}`;

  // Seats that work normally, seats with a story, seats that never came.
  const fine = [2, 3, 4, 5, 7, 8, 9, 10, 11];
  const calls = new Map();

  // One question fans out into a few calls seconds apart, then the learner reads.
  // `silent` is a stretch without any call, `fixed` are calls at given seconds.
  function work(n, { count, from, to, silent = [], fixed = [] }) {
    const at = [...fixed];
    const allowed = (s) => s <= to && !silent.some(([a, b]) => s > a && s < b);
    while (at.length < count) {
      let s = between(from, to);
      for (let k = between(3, 9); k > 0 && at.length < count; k--) {
        if (allowed(s)) at.push(s);
        s += between(2, 9);
      }
    }
    calls.set(n, at.sort((a, b) => a - b));
  }

  // Quiet: eleven minutes without a call at QUIET_AT_SEC, back a little later.
  work(1, { count: 70, from: 0, to: 11_600, fixed: [0, QUIET_AT_SEC - 665], silent: [[QUIET_AT_SEC - 665, QUIET_AT_SEC + 30]] });
  work(6, { count: 210, from: 1_900, to: 12_200, fixed: [QUIET_AT_SEC - 650], silent: [[QUIET_AT_SEC - 650, QUIET_AT_SEC + 90]] });
  // Stuck: three calls in the quarter of an hour before STUCK_AT_SEC, 250 s apart on average,
  // and still 225 s on average at QUIET_AT_SEC.
  work(12, {
    count: 60, from: 6_900, to: 12_800,
    fixed: [STUCK_AT_SEC - 740, STUCK_AT_SEC - 504, STUCK_AT_SEC - 240, QUIET_AT_SEC - 300, QUIET_AT_SEC - 189],
    silent: [[STUCK_AT_SEC - 900, QUIET_AT_SEC + 200]],
  });
  // Left early and never came back.
  work(14, { count: 46, from: 2_900, to: 5_800 });

  // The nine others share what is left of the calls. Each of them has asked something shortly
  // before QUIET_AT_SEC. Seat 4 is reading a long answer then: 262 s without a call, and fine.
  const rest = TOTAL_CALLS - [...calls.values()].reduce((sum, at) => sum + at.length, 0);
  const weight = fine.map(() => 0.7 + rnd() * 0.6);
  const share = weight.map((w) => Math.floor((rest * w) / weight.reduce((a, b) => a + b)));
  share[0] += rest - share.reduce((a, b) => a + b);
  fine.forEach((n, i) => {
    const ago = n === 4 ? 262 : between(15, 180);
    work(n, {
      count: share[i], from: between(300, 2_600), to: LAST_SEC - between(0, 2_400),
      fixed: [QUIET_AT_SEC - ago, QUIET_AT_SEC - ago - between(20, 60), QUIET_AT_SEC - ago - between(200, 400)],
      silent: n === 4 ? [[QUIET_AT_SEC - ago, QUIET_AT_SEC + 40]] : [],
    });
  });

  const seen = [...calls.keys()].sort((a, b) => a - b);
  // Milliseconds. Most calls take a few seconds, a few take minutes.
  const duration = () => {
    const kind = rnd();
    if (kind < 0.6) return between(2_000, 6_000);
    if (kind < 0.92) return between(6_000, 15_000);
    if (kind < 0.99) return between(15_000, 60_000);
    return between(60_000, 280_000);
  };
  const rows = seen
    .flatMap((n, i) => calls.get(n).map((sec) => [i, sec, 200, duration()]))
    .sort((a, b) => a[1] - b[1] || a[0] - b[0]);

  return {
    _comment: [
      "An invented class, made by make-invented-class.mjs with a fixed seed. It never took place.",
      "rows[] = [seat_index, seconds_after_base_utc, status, latency_ms]; seat_index indexes seats[].",
      "Fields are the usage_log columns the board reads. Every status is 200, as in data from before",
      "failures were recorded: a property of this file, not a claim that nothing failed.",
    ],
    cohort_id: "invented-class",
    session_id: "invented-class-morning",
    base_utc: "2001-02-03 00:00:00",
    seats: seen.map(seat),
    roster: Array.from({ length: 15 }, (_, i) => seat(i + 1)),
    labels: {
      stuck: [seat(12)],
      quiet: [seat(1), seat(6)],
      fine: fine.map(seat),
      never_connected: [seat(13), seat(15)],
      left_early: [seat(14)],
    },
    rows,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = new URL("./invented-class.json", import.meta.url);
  writeFileSync(file, `${JSON.stringify(makeInventedClass())}\n`);
  console.log(`wrote ${fileURLToPath(file)}`);
}
