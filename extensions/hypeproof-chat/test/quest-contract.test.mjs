// #671 — quest-world contract check in validateAndRepairHtml, and the live_server
// path running that gate on index.html. Synthetic documents only.
// Run: node --experimental-strip-types --test test/quest-contract.test.mjs

import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

const { validateAndRepairHtml } = await import("../src/htmlStructure.ts");
const { serveStatic } = await import("../src/liveServerHelpers.ts");

const MARKER = '<meta name="hp-quest-skeleton" content="1">';
const REQUIRED = ['id="hp-quest-title"', 'id="hp-quest-stage"', 'id="hp-quest-finish"'];

function questDoc(omit) {
  const parts = REQUIRED.filter((r) => r !== omit).map((r) => `<div ${r}>x</div>`);
  return `<!doctype html><html><head>${MARKER}<title>퀘스트</title></head><body>${parts.join("")}</body></html>`;
}

function servedIndex(html) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hp-quest-"));
  try {
    fs.writeFileSync(path.join(dir, "index.html"), html);
    const r = serveStatic(dir, "/");
    return { ...r, text: r.body.toString("utf8"), dir };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// TC-0431
test("test_tc_0431_quest_document_missing_required_element_is_blocked", () => {
  const r = validateAndRepairHtml(questDoc('id="hp-quest-stage"'));
  assert.equal(r.blocked, true);
  assert.ok(r.issues.length >= 1);
  assert.ok(r.issues.some((i) => i.includes("hp-quest-stage") && /[가-힣]/.test(i)), "names the missing element in Korean");
  assert.ok(!r.issues.some((i) => i.includes("hp-quest-title")), "present elements are not reported");
});

// TC-0431: the removed element's id string still lingers in a comment, a data-id, another attribute's value and a script
test("test_tc_0431_removed_element_is_blocked_even_when_its_id_text_remains", () => {
  const leftovers = [
    '<!-- <div id="hp-quest-stage">x</div> -->',
    '<div data-id="hp-quest-stage">x</div>',
    `<div title='id="hp-quest-stage"'>x</div>`,
    '<script>el.innerHTML = \'<div id="hp-quest-stage"></div>\';</script>',
  ];
  for (const leftover of leftovers) {
    const html = questDoc('id="hp-quest-stage"').replace("</body>", `${leftover}</body>`);
    const r = validateAndRepairHtml(html);
    assert.equal(r.blocked, true, leftover);
    assert.ok(r.issues.some((i) => i.includes("hp-quest-stage") && /[가-힣]/.test(i)), leftover);
    assert.ok(!r.issues.some((i) => i.includes("hp-quest-title")), leftover);
  }
});

// TC-0432
test("test_tc_0432_complete_quest_document_passes", () => {
  const r = validateAndRepairHtml(questDoc(null));
  assert.equal(r.blocked, false);
  assert.deepEqual(r.issues, []);
});

// TC-0433
test("test_tc_0433_ordinary_document_without_marker_has_no_contract_check", () => {
  const html = "<!doctype html><html><body><h1>홈페이지</h1></body></html>";
  const r = validateAndRepairHtml(html);
  assert.equal(r.blocked, false);
  assert.deepEqual(r.issues, []);
});

// TC-0433: the marker appears only as an example in a comment or a script string, not as a real <meta>
test("test_tc_0433_ordinary_document_with_marker_example_only_in_comment_passes", () => {
  const docs = [
    `<!doctype html><html><head><!-- 예시: ${MARKER} --></head><body><h1>홈페이지</h1></body></html>`,
    `<!doctype html><html><head><script>const s = '${MARKER}';</script></head><body><h1>홈페이지</h1></body></html>`,
    `<!doctype html><html><head><meta name="description" content='${MARKER}'></head><body><h1>홈페이지</h1></body></html>`,
  ];
  for (const html of docs) {
    const r = validateAndRepairHtml(html);
    assert.equal(r.blocked, false, html);
    assert.deepEqual(r.issues, [], html);
  }
  // Served through live_server unchanged, too.
  const served = servedIndex(docs[0]);
  assert.equal(served.status, 200);
  assert.ok(served.text.includes("<h1>홈페이지</h1>"));
});

// TC-0434
test("test_tc_0434_live_server_does_not_serve_unterminated_comment", () => {
  const broken = "<body><!-- open forever\n<footer>BROKEN-FOOTER</footer></body>";
  const r = servedIndex(broken);
  assert.ok(!r.text.includes("BROKEN-FOOTER"), "broken document is not served");
  assert.ok(r.text.includes("닫히지 않은 HTML 주석"), "blocked issue text is shown");
});

// TC-0434 retry: an unterminated comment is blocked, and once the same file is fixed it is served again
test("test_tc_0434_live_server_serves_document_after_fix", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hp-quest-"));
  try {
    const file = path.join(dir, "index.html");
    fs.writeFileSync(file, "<body><!-- open forever\n<p>고친 문서</p><footer>BROKEN-FOOTER</footer></body>");
    const blocked = serveStatic(dir, "/").body.toString("utf8");
    assert.ok(!blocked.includes("BROKEN-FOOTER"), "broken document is not served");
    assert.ok(blocked.includes("닫히지 않은 HTML 주석"), "blocked issue text is shown");

    fs.writeFileSync(file, "<body><!-- ok --><p>고친 문서</p></body>");
    const fixed = serveStatic(dir, "/");
    const text = fixed.body.toString("utf8");
    assert.equal(fixed.status, 200);
    assert.ok(text.includes("고친 문서"));
    assert.ok(!text.includes("닫히지 않은"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// TC-0435
test("test_tc_0435_live_server_serves_repaired_html", () => {
  const r = servedIndex("<body><!-- Footer */<p>x</p></body>");
  assert.equal(r.status, 200);
  assert.ok(r.text.includes("<!-- Footer -->"));
  assert.ok(r.text.includes("<p>x</p>"));
});

// TC-0435: a complete quest document with the <!-- Footer */ typo is served repaired; an incomplete one is blocked
test("test_tc_0435_live_server_blocks_incomplete_quest_document", () => {
  const typo = questDoc(null).replace("</body>", "<!-- Footer */<p>x</p></body>");
  const repaired = servedIndex(typo);
  assert.equal(repaired.status, 200);
  assert.ok(repaired.text.includes("<!-- Footer -->"), "typo is repaired");
  assert.ok(!repaired.text.includes("<!-- Footer */"));
  assert.ok(repaired.text.includes("<p>x</p>"));
  assert.ok(repaired.text.includes('id="hp-quest-finish"'), "the quest document itself is served");

  const r = servedIndex(questDoc('id="hp-quest-finish"').replace("</body>", "<!-- Footer */<p>x</p></body>"));
  assert.ok(!r.text.includes('id="hp-quest-title"'));
  assert.ok(r.text.includes("hp-quest-finish"));
});

// TC-0436
test("test_tc_0436_structural_behavior_unchanged", () => {
  assert.equal(validateAndRepairHtml("<body><!-- open").blocked, true);
  assert.equal(validateAndRepairHtml("<body><script>x();</body>").blocked, true);
  const r = validateAndRepairHtml("<style>a{} /* ok */</style><!-- t */<p>y</p>");
  assert.ok(r.html.includes("/* ok */"));
  assert.ok(r.html.includes("<!-- t -->"));
});
