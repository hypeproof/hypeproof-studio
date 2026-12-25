import { readDesignFile } from "./lib/design-token-values.mjs";
// REQ-STUDIO-TYPE-SCALE — CGP-DS-R-008 (REQ-CGP-DS-09, DES-CGP-DS-09; DES-02 extended to the
// personal chat surface by DEC-29): learner-read text uses a semantic type scale whose smallest
// step is 14px, and the scale follows the learner's text-size choice (CGP-DS-R-009, #1902).
//   node --experimental-strip-types test/type-scale.smoke.mjs
//
// The webview has no DOM in tests, so this smoke computes font sizes itself: it parses every
// webview CSS file in bundle order, matches selectors against element chains that mirror the
// personal chat's markup (task workspace → conversation → chat shell), and runs the cascade
// (media queries, !important, specificity, source order, inheritance, custom properties
// substituted where they are declared, calc). It cannot see a real render; the cascade it models
// is the one the browser applies to these chains.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SRC = new URL("../webview-ui/src/", import.meta.url);
const read = (f) => readDesignFile(new URL(f, SRC), "utf8");
// Stylesheet order in the built bundle (vite build, checked in dist/assets/index.css): main.tsx
// imports tokens.css first, then modules pull in localReview/start/citationPreview/quoteAction/codeBlock/
// quoteAction/taskWorkspace before the explicit styles.css and chatDetails.css imports.
const ORDER = ["tokens.css", "radiusScale.css", "AutomationPanel.css", "focusGeometry.css", "localReview.css", "start.css", "memberApproval.css", "modalSurface.css", "writeApprovalDialog.css", "recipientMemory.css", "outboundDialog.css", "problemReport.css", "UserQuestionCard.css", "answerAttempts.css", "accuracyEducation.css", "annotationTray.css", "styleTweak.css", "citationPreview.css", "taskAppearance.css", "quoteAction.css", "lessonSettingsChange.css", "taskActivity.css", "memoryUse.css", "mathRender.css", "codeBlock.css", "refusalBanner.css", "learningBlockCard.css", "goalStatusBar.css", "myQuestions.css", "coachRunState.css", "lessonTip.css", "whatsNew.css", "planFirst.css", "questIntake.css", "projectIdeas.css", "taskWorkspace.css", "keyboardNavigation.css", "styles.css", "chatDetails.css", "tooltips.css", "koreanProse.css", "voice.css"];
// The DEC-29 scope: files that style only the personal task workspace and its chat.
const PERSONAL_FILES = ["chatDetails.css", "taskWorkspace.css", "citationPreview.css", "codeBlock.css", "taskAppearance.css"];
const FLOOR = 14;
// Files whose rules also style other surfaces (classroom chat, start page).
const SHARED_FILES = ["refusalBanner.css", "styles.css", "start.css", "quoteAction.css", "myQuestions.css", "coachRunState.css", "writeApprovalDialog.css", "recipientMemory.css", "outboundDialog.css"];
const STEPS = { base: 0, large: 2, xlarge: 4 };

// ─── CSS parsing ───────────────────────────────────────────────────────────────────────────────
function splitTop(s, sep) {
  const out = []; let depth = 0, cur = "", q = null;
  for (const ch of s) {
    if (q) { cur += ch; if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (ch === sep && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
function parseCss(raw, file, base) {
  const css = raw.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [];
  const walk = (from, to, media) => {
    let i = from;
    while (i < to) {
      const open = css.indexOf("{", i);
      if (open < 0 || open >= to) return;
      const head = css.slice(i, open).trim();
      let depth = 1, j = open + 1;
      for (; j < to && depth; j++) depth += css[j] === "{" ? 1 : css[j] === "}" ? -1 : 0;
      const close = j - 1;
      if (/^@media\b/.test(head)) walk(open + 1, close, [...media, head.replace(/^@media\s*/, "")]);
      else if (!head.startsWith("@")) {
        const decls = splitTop(css.slice(open + 1, close), ";").map((d) => {
          const k = d.indexOf(":");
          let v = d.slice(k + 1).trim(); const important = /!\s*important$/i.test(v);
          if (important) v = v.replace(/!\s*important$/i, "").trim();
          return { prop: d.slice(0, k).trim().toLowerCase(), value: v, important };
        }).filter((d) => d.prop);
        rules.push({ file, media, text: head.replace(/\s+/g, " "), selectors: splitTop(head, ",").map(parseSelector), decls, order: base + rules.length });
      }
      i = close + 1;
    }
  };
  walk(0, css.length, []);
  return rules;
}
// Each stylesheet text is parsed once. A rule's `order` is its file's bundle position times 1e6 plus
// its place in the file, so it does not move when another file changes, and the parsed rules (and
// what was matched against them) can be shared by every check() that sees the same text.
export const stats = { sheetsParsed: 0, selectorMatches: 0 };
const sheetCache = new Map();
function parsedSheet(file, raw, index) {
  const key = `${index}\u0000${file}\u0000${raw}`;
  let sheet = sheetCache.get(key);
  if (!sheet) {
    stats.sheetsParsed++;
    const rules = parseCss(raw, file, index * 1e6);
    sheet = { id: sheetCache.size, rules, rel: rules.filter((r) => r.decls.some(typeRelevant)) };
    sheetCache.set(key, sheet);
  }
  return sheet;
}
export function loadRules(files) {
  const sheets = ORDER.map((f, i) => parsedSheet(f, files[f], i));
  const rules = sheets.flatMap((s) => s.rules);
  rules.sheets = sheets;
  return rules;
}

// Selector → list of { combinator, compound } from left to right.
function parseCompound(s) {
  const c = { tag: null, classes: [], attrs: [], pseudos: [], element: null };
  let i = 0;
  const ident = () => { const m = /^-?[\w-]+/.exec(s.slice(i)); i += m ? m[0].length : 0; return m ? m[0] : ""; };
  const group = () => { let depth = 0, start = i; for (; i < s.length; i++) { if (s[i] === "(") depth++; if (s[i] === ")" && --depth === 0) { i++; break; } } return s.slice(start + 1, i - 1); };
  while (i < s.length) {
    const ch = s[i];
    if (ch === "*") { i++; continue; }
    if (ch === ".") { i++; c.classes.push(ident()); continue; }
    if (ch === "#") { i++; c.attrs.push({ name: "id", op: "=", value: ident() }); continue; }
    if (ch === "[") {
      const end = s.indexOf("]", i);
      const m = /^\[\s*([\w-]+)\s*(?:([~|^$*]?=)\s*("?)([^"\]]*)\3\s*(i)?)?\s*\]$/.exec(s.slice(i, end + 1));
      if (!m) throw new Error(`attribute selector not understood: ${s}`);
      c.attrs.push({ name: m[1], op: m[2] ?? null, value: m[4] ?? null });
      i = end + 1; continue;
    }
    if (ch === ":") {
      if (s[i + 1] === ":") { i += 2; c.element = ident(); if (s[i] === "(") group(); continue; } // ::highlight(name) and other functional pseudo-elements
      i++; const name = ident().toLowerCase();
      const arg = s[i] === "(" ? group() : null;
      c.pseudos.push({ name, arg, list: arg !== null && /^(not|is|where|has)$/.test(name) ? splitTop(arg, ",").map(parseSelector) : null });
      continue;
    }
    if (/[\w-]/.test(ch)) { c.tag = ident().toLowerCase(); continue; }
    throw new Error(`selector not understood: ${s}`);
  }
  return c;
}
function parseSelector(sel) {
  const parts = []; let comb = " ", cur = "", depth = 0;
  const flush = () => { if (cur.trim()) parts.push({ comb, compound: parseCompound(cur.trim()) }); cur = ""; };
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (depth === 0 && /[\s>+~]/.test(ch)) {
      let j = i; while (j < sel.length && /\s/.test(sel[j])) j++;
      const sym = /[>+~]/.test(sel[j]) ? sel[j] : null;
      if (sym) { j++; while (j < sel.length && /\s/.test(sel[j])) j++; }
      if (cur.trim()) { flush(); comb = sym ?? " "; }
      i = j - 1; continue;
    }
    cur += ch;
  }
  flush();
  if (parts.length) parts[0].comb = null;
  return { text: sel, parts, spec: specificityOf(parts) };
}
function specificityOf(parts) {
  let a = 0, b = 0, c = 0;
  for (const { compound: k } of parts) {
    a += k.attrs.filter((x) => x.name === "id" && x.op === "=").length;
    b += k.classes.length + k.attrs.filter((x) => !(x.name === "id" && x.op === "=")).length;
    c += (k.tag ? 1 : 0) + (k.element ? 1 : 0);
    for (const p of k.pseudos) {
      if (p.name === "where") continue;
      if (p.list) { const best = p.list.map((s) => s.spec).sort((x, y) => y - x)[0] ?? 0; a += Math.floor(best / 1e6); b += Math.floor(best / 1e3) % 1e3; c += best % 1e3; }
      else b++;
    }
  }
  return a * 1e6 + b * 1e3 + c;
}

// ─── Matching ──────────────────────────────────────────────────────────────────────────────────
// A probe element: { tag, classes:Set, attrs:Map, root:boolean }. Resting state: no hover, focus,
// disabled or checked. Structural pseudo-classes may hold for some instance, so they match.
const STATE = new Set(["hover", "active", "focus", "focus-visible", "focus-within", "disabled", "checked", "placeholder-shown", "visited", "target", "invalid", "indeterminate", "empty", "popover-open", "modal", "open", "fullscreen", "autofill"]);
const STRUCTURAL = new Set(["first-child", "last-child", "nth-child", "nth-of-type", "nth-last-child", "first-of-type", "last-of-type", "only-child", "only-of-type", "lang", "dir", "enabled", "link", "any-link", "defined", "read-only", "read-write"]);
function attrOk(el, a) {
  if (!el.attrs.has(a.name)) return false;
  if (a.op === null) return true;
  const v = el.attrs.get(a.name);
  if (a.op === "=") return v === a.value;
  if (a.op === "~=") return v.split(/\s+/).includes(a.value);
  if (a.op === "^=") return v.startsWith(a.value);
  if (a.op === "$=") return v.endsWith(a.value);
  if (a.op === "*=") return v.includes(a.value);
  return v === a.value || v.startsWith(`${a.value}-`);
}
function compoundOk(el, k, chain, idx) {
  if (k.element) return false; // pseudo-elements are not the element's own text
  if (k.tag && k.tag !== el.tag) return false;
  for (const c of k.classes) if (!el.classes.has(c)) return false;
  for (const a of k.attrs) if (!attrOk(el, a)) return false;
  for (const p of k.pseudos) {
    if (p.name === "root") { if (!el.root) return false; continue; }
    if (p.name === "not") { if (p.list.some((s) => matchesAt(s, chain, idx))) return false; continue; }
    if (p.name === "is" || p.name === "where") { if (!p.list.some((s) => matchesAt(s, chain, idx))) return false; continue; }
    if (p.name === "has") { if (!el.has?.includes(p.arg.trim())) return false; continue; }
    if (STATE.has(p.name)) return false;
    if (STRUCTURAL.has(p.name)) continue;
    throw new Error(`pseudo-class :${p.name} is not modelled; add it to STATE or STRUCTURAL`);
  }
  return true;
}
// Right-to-left with descendant and child combinators. Siblings are not modelled, so a sibling
// combinator (+ ~) counts as possible: the rule may apply, and it is never silently dropped.
function matchesAt(sel, chain, idx) {
  const go = (pi, ci) => {
    if (!compoundOk(chain[ci], sel.parts[pi].compound, chain, ci)) return false;
    if (pi === 0) return true;
    const comb = sel.parts[pi].comb;
    if (comb === ">") return ci > 0 && go(pi - 1, ci - 1);
    if (comb === "+" || comb === "~") return true;
    for (let up = ci - 1; up >= 0; up--) if (go(pi - 1, up)) return true;
    return false;
  };
  return go(sel.parts.length - 1, idx);
}

// ─── Media ─────────────────────────────────────────────────────────────────────────────────────
function mediaOk(list, env) {
  return list.every((q) => splitTop(q, ",").some((alt) => alt.split(/\s+and\s+/).every((f) => {
    const m = /^\(\s*([\w-]+)\s*:\s*([^)]+?)\s*\)$/.exec(f.trim());
    if (!m) throw new Error(`media feature not modelled: ${f}`);
    const [, name, v] = m; const px = parseFloat(v);
    if (name === "max-width") return env.w <= px;
    if (name === "min-width") return env.w >= px;
    if (name === "max-height") return env.h <= px;
    if (name === "min-height") return env.h >= px;
    if (name === "forced-colors") return v === "active" ? env.forced : !env.forced;
    if (name === "prefers-reduced-motion") return v === "reduce" ? env.reduce : !env.reduce;
    if (name === "prefers-reduced-transparency") return v !== "reduce"; // the measured environment never asks for reduced transparency
    throw new Error(`media feature not modelled: ${name}`);
  })));
}

// ─── Cascade ───────────────────────────────────────────────────────────────────────────────────
const elementCache = new Map();
function element(desc) {
  let el = elementCache.get(desc);
  if (!el) elementCache.set(desc, (el = buildElement(desc)));
  return el;
}
function buildElement(desc) {
  const k = parseCompound(desc);
  const attrs = new Map(k.attrs.map((a) => [a.name, a.value ?? ""]));
  // A test-only attribute marks a classroom shell that holds a mission sentence, so the mission header's
  // `.hps-shell:has(> .hp-mission .hp-mission-sentence)` rules can match (CGP-DS-R-008 classroom).
  const has = attrs.get("data-test-has") === "mission" ? ["> .hp-mission .hp-mission-sentence"] : undefined;
  return { tag: k.tag ?? "div", classes: new Set(k.classes), attrs, root: false, desc, has };
}
function substitute(value, lookup, seen = new Set()) {
  let out = value, guard = 0;
  while (/var\(/.test(out)) {
    if (++guard > 50) throw new Error(`var() did not resolve: ${value}`);
    out = out.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*((?:[^()]|\([^()]*\))*))?\)/, (_, name, fb) => {
      const v = seen.has(name) ? undefined : lookup(name);
      if (v !== undefined) return v;
      if (fb !== undefined) return fb.trim();
      throw new Error(`undefined custom property ${name} in "${value}"`);
    });
  }
  return out;
}
function evalLength(v, parentPx) {
  v = v.trim();
  if (v === "inherit") return parentPx;
  const one = (t) => {
    t = t.trim();
    let m;
    if ((m = /^(-?\d*\.?\d+)px$/.exec(t))) return +m[1];
    if ((m = /^(-?\d*\.?\d+)em$/.exec(t))) return +m[1] * parentPx;
    if ((m = /^(-?\d*\.?\d+)%$/.exec(t))) return (+m[1] / 100) * parentPx;
    return null;
  };
  const simple = one(v);
  if (simple !== null) return simple;
  const calc = /^calc\((.*)\)$/.exec(v);
  if (calc) {
    const expr = calc[1].replace(/(-?\d*\.?\d+)(px|em|%)/g, (t) => String(one(t)));
    if (!/^[\d.\s+\-*/()]+$/.test(expr)) throw new Error(`calc() not modelled: ${v}`);
    return Function(`"use strict"; return (${expr});`)();
  }
  throw new Error(`font-size value not modelled: ${v}`);
}
// Cascade order: importance, then specificity, then source order (rule, then declaration).
const beats = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false; };
// compute() depends on `env` only through which rules' media queries hold, and many viewports in
// ENVS select the same rules. Results are memoized per rule list, by that set of live rules and by
// `descs`, so an identical cascade is evaluated once instead of once per viewport (#3417: this
// sweep was 7.6 min of CI). The verdicts are unchanged: same inputs, same function.
const computeCache = new WeakMap();
const ROOT_EL = { tag: "html", classes: new Set(), attrs: new Map(), root: true, desc: "html" };
// The element chain for `descs` with a key per prefix: matching an element depends only on the
// chain down to it, so the matches are kept per prefix and found once however many sizes ask.
function chainFor(descs) {
  const chain = [ROOT_EL, ...descs.map(element)], keys = [];
  let key = "";
  chain.forEach((el, i) => keys.push((key += (i ? "\u0001" : "") + el.desc)));
  return { chain, keys };
}
const specCache = new Map(), sheetMatchCache = new Map();
function specOf(r, chain, ci, byText) {
  let spec = byText.get(r.text);
  if (spec === undefined) {
    stats.selectorMatches++;
    spec = null;
    for (const s of r.selectors) if (matchesAt(s, chain, ci) && (spec === null || s.spec > spec)) spec = s.spec;
    byText.set(r.text, spec);
  }
  return spec;
}
// [rule, specificity] for every live rule that matches element `ci` of the chain.
function matchedRules(rules, live, chain, keys, ci, uncached) {
  const out = [];
  if (uncached) {
    for (const r of rules) {
      if (!live.has(r)) continue;
      const spec = r.selectors.filter((s) => matchesAt(s, chain, ci)).map((s) => s.spec).sort((x, y) => y - x)[0];
      if (spec !== undefined) out.push([r, spec]);
    }
    return out;
  }
  const key = keys[ci];
  let bySheet = sheetMatchCache.get(key), byText = specCache.get(key);
  if (!bySheet) { sheetMatchCache.set(key, (bySheet = new Map())); specCache.set(key, (byText = new Map())); }
  for (const sheet of rules.sheets) {
    let m = bySheet.get(sheet.id);
    if (!m) {
      m = [];
      for (const r of sheet.rel) { const spec = specOf(r, chain, ci, byText); if (spec !== null) m.push([r, spec]); }
      bySheet.set(sheet.id, m);
    }
    for (const e of m) if (live.has(e[0])) out.push(e);
  }
  return out;
}
export function compute(rules, descs, env, { uncached = false } = {}) {
  if (uncached) return computeLive(rules, env, descs, true);
  let perRules = computeCache.get(rules);
  if (!perRules) computeCache.set(rules, (perRules = { lives: new Map(), results: new Map() }));
  const envKey = `${env.w}x${env.h}:${env.forced}:${env.reduce}`;
  let lv = perRules.lives.get(envKey);
  if (!lv) {
    const mask = rules.map((r) => (mediaOk(r.media, env) ? "1" : "0")).join("");
    const live = rules.filter((r) => mediaOk(r.media, env));
    perRules.lives.set(envKey, (lv = { mask, live }));
  }
  const key = `${lv.mask}\u0000${descs.join("\u0001")}`;
  if (!perRules.results.has(key)) perRules.results.set(key, computeLive(rules, env, descs, false));
  return perRules.results.get(key);
}
// Computes font-size (px) and the winning declaration for the last element of `descs`.
function computeLive(rules, env, descs, uncached) {
  const live = liveSet(rules, env, uncached);
  const { chain, keys } = chainFor(descs);
  let parentPx = 16, parentVars = new Map(), winner = null;
  for (let ci = 0; ci < chain.length; ci++) {
    const best = new Map();
    for (const [r, spec] of matchedRules(rules, live, chain, keys, ci, uncached)) {
      r.decls.forEach((d, di) => {
        if (d.prop !== "font-size" && !d.prop.startsWith("--")) return;
        const key = [d.important ? 1 : 0, spec, r.order, di];
        const cur = best.get(d.prop);
        if (!cur || beats(key, cur.key)) best.set(d.prop, { key, d, r });
      });
    }
    // Custom properties: substituted on the element that declares them, then inherited as values.
    const vars = new Map(parentVars);
    const declared = new Map([...best].filter(([p]) => p.startsWith("--")).map(([p, w]) => [p, w.d.value]));
    const resolving = new Set();
    const lookup = (name) => {
      if (declared.has(name)) {
        if (resolving.has(name)) throw new Error(`custom property cycle at ${name}`);
        resolving.add(name);
        const v = substitute(declared.get(name), lookup);
        resolving.delete(name); declared.delete(name); vars.set(name, v);
        return v;
      }
      return vars.get(name);
    };
    for (const name of [...declared.keys()]) if (declared.has(name)) lookup(name);
    const fs = best.get("font-size");
    // The VS Code webview injects `body { font-size: var(--vscode-font-size) }` (13px).
    const px = fs ? evalLength(substitute(fs.d.value, (n) => vars.get(n)), parentPx) : chain[ci].tag === "body" ? 13 : parentPx;
    if (fs || ci === chain.length - 1) winner = fs ? { px, file: fs.r.file, rule: fs.r.text, value: fs.d.value, own: true } : winner && { ...winner, px, own: false };
    parentPx = px; parentVars = vars;
  }
  return winner ?? { px: parentPx, own: false };
}

// CGP-DS-D-005 (DES-CGP-DS-09) — the other three inherited text properties the scale fixes:
// font-weight, letter-spacing and line-height, computed with the same cascade as font-size. The
// user-agent rules that matter are modelled at the lowest priority: headings, b, strong and th are
// bold; form controls reset weight, tracking and line-height to normal (Chromium's
// `font: -webkit-small-control`), so they do not inherit them unless an author rule says
// `font: inherit` or sets the longhand. A `font` shorthand other than `inherit` is not modelled
// and throws, so a new one cannot slip past.
const UA_BOLD = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "b", "strong", "th"]);
const UA_CONTROL = new Set(["button", "input", "textarea", "select"]);
const TYPE_PROPS = ["font-weight", "letter-spacing", "line-height"];
function weightOf(v, parent) {
  if (v === "inherit") return parent;
  if (v === "normal") return 400;
  if (v === "bold") return 700;
  if (v === "bolder") return parent < 350 ? 400 : parent < 550 ? 700 : 900;
  if (v === "lighter") return parent < 550 ? 100 : parent < 750 ? 400 : 700;
  if (/^\d+$/.test(v)) return +v;
  throw new Error(`font-weight value not modelled: ${v}`);
}
function trackingOf(v, px, parent) {
  if (v === "inherit") return parent;
  if (v === "normal" || v === "0") return 0;
  let m;
  if ((m = /^(-?\d*\.?\d+)px$/.exec(v))) return +m[1];
  if ((m = /^(-?\d*\.?\d+)em$/.exec(v))) return +m[1] * px;
  throw new Error(`letter-spacing value not modelled: ${v}`);
}
// A line-height is kept as it inherits: a unitless number stays a factor, a length is fixed where
// it is declared. `ratio` is what the reader sees on this element (line box / font size).
function leadingOf(v, px, parent) {
  if (v === "inherit") return parent;
  if (v === "normal") return { normal: true };
  let m;
  if ((m = /^(\d*\.?\d+)$/.exec(v))) return { factor: +m[1] };
  if ((m = /^(\d*\.?\d+)px$/.exec(v))) return { px: +m[1] };
  if ((m = /^(\d*\.?\d+)(em|%)$/.exec(v))) return { px: (+m[1] / (m[2] === "%" ? 100 : 1)) * px };
  throw new Error(`line-height value not modelled: ${v}`);
}
// Only rules that declare one of these properties take part (cached per rule list and viewport).
const typeRuleCache = new WeakMap();
const typeRelevant = (d) => d.prop === "font-size" || d.prop === "font" || TYPE_PROPS.includes(d.prop) || d.prop.startsWith("--");
function liveSet(rules, env, uncached = false) {
  const fresh = () => new Set(rules.filter((r) => mediaOk(r.media, env) && r.decls.some(typeRelevant)));
  if (uncached) return fresh();
  let byEnv = typeRuleCache.get(rules);
  if (!byEnv) typeRuleCache.set(rules, (byEnv = new Map()));
  const key = `${env.w}x${env.h}:${env.forced}:${env.reduce}`;
  if (!byEnv.has(key)) byEnv.set(key, fresh());
  return byEnv.get(key);
}
export function typeOf(rules, descs, env, { uncached = false } = {}) {
  const { chain, keys } = chainFor(descs);
  const live = liveSet(rules, env, uncached);
  let px = 16, vars = new Map();
  let cur = { "font-weight": 400, "letter-spacing": 0, "line-height": { normal: true } };
  const from = { "font-weight": "initial", "letter-spacing": "initial", "line-height": "initial" };
  for (let ci = 0; ci < chain.length; ci++) {
    const best = new Map();
    for (const [r, spec] of matchedRules(rules, live, chain, keys, ci, uncached)) {
      r.decls.forEach((d, di) => {
        if (d.prop !== "font-size" && d.prop !== "font" && !TYPE_PROPS.includes(d.prop) && !d.prop.startsWith("--")) return;
        const key = [d.important ? 1 : 0, spec, r.order, di];
        const w = best.get(d.prop);
        if (!w || beats(key, w.key)) best.set(d.prop, { key, d, r });
      });
    }
    const next = new Map(vars);
    const declared = new Map([...best].filter(([p]) => p.startsWith("--")).map(([p, w]) => [p, w.d.value]));
    const lookup = (name) => { if (declared.has(name)) { const v = substitute(declared.get(name), lookup); declared.delete(name); next.set(name, v); return v; } return next.get(name); };
    for (const name of [...declared.keys()]) if (declared.has(name)) lookup(name);
    vars = next;
    const val = (w) => substitute(w.d.value, (n) => vars.get(n)).trim();
    const fs = best.get("font-size");
    px = fs ? evalLength(val(fs), px) : chain[ci].tag === "body" ? 13 : px;
    const font = best.get("font");
    if (font && val(font) !== "inherit") throw new Error(`font shorthand not modelled: ${font.r.text} { font: ${font.d.value} }`);
    const tag = chain[ci].tag;
    const out = {};
    for (const prop of TYPE_PROPS) {
      let w = best.get(prop);
      if (font && (!w || beats(font.key, w.key))) w = { d: { value: "inherit" }, r: font.r, viaFont: true };
      let v, src;
      if (w) { v = val(w); src = `${w.r.file}: ${w.r.text} { ${w.viaFont ? "font" : prop}: ${w.d.value} }`; }
      else if (prop === "font-weight" && UA_BOLD.has(tag)) { v = "bold"; src = `user agent: ${tag} { font-weight: bold }`; }
      else if (UA_CONTROL.has(tag)) { v = "normal"; src = `user agent: ${tag} { ${prop}: normal }`; }
      else { v = "inherit"; src = null; }
      out[prop] = prop === "font-weight" ? weightOf(v, cur[prop]) : prop === "letter-spacing" ? trackingOf(v, px, cur[prop]) : leadingOf(v, px, cur[prop]);
      if (src) from[prop] = src;
    }
    cur = out;
  }
  const lh = cur["line-height"];
  return { px, weight: cur["font-weight"], tracking: cur["letter-spacing"], leading: lh.normal ? null : lh.factor ?? lh.px / px, from: { ...from } };
}

// ─── Contexts and probes ───────────────────────────────────────────────────────────────────────
const PAGE = ["body", "div#root"];
const WS = [...PAGE, "div.tw-workspace"];
const MAIN = [...WS, "section.tw-main"];
const shellCtx = (size) => [...MAIN, "div.tw-conversation", `div.hps-shell[data-chat-detail="personal"]${size === "base" ? "" : `[data-text-size="${size}"]`}`];
// The personal chat header is portalled into the task heading (ChatPanel createPortal → headingSlot).
const HEAD = [...MAIN, "header.tw-heading"];
const PORTAL = [...HEAD, "div.tw-heading-slot", "header.hps-header"];
const RAIL = [...WS, "nav.tw-rail"];
const SOURCES = [...WS, "aside.tw-sources"];
const CONTEXT_COMPOUNDS = new Set(["div.tw-workspace", ".tw-workspace", '.hps-shell[data-chat-detail="personal"]', ".tw-heading", ".tw-conversation", ".tw-main"]);
// Element chain for a selector: its compounds become nested elements (pseudo-classes dropped; the
// element then lacks whatever a :not() excludes, which is the case :not() selects).
function chainOf(selector) {
  const out = [];
  for (const part of splitTop(selector.replace(/\s*>\s*/g, " "), " ")) {
    const bare = part.replace(/:[\w-]+(\((?:[^()]|\([^()]*\))*\))?/g, "");
    if (!bare || CONTEXT_COMPOUNDS.has(bare)) continue;
    out.push(/^[a-z]/.test(bare) ? bare : `span${bare}`);
  }
  return out;
}
function contextOf(selector) {
  if (/\.tw-rail|\.tw-search|\.tw-task|\.tw-local-note|\.tw-empty-search|\.tw-brand|\.tw-mark/.test(selector)) return () => RAIL;
  if (/\.tw-source|\.tw-sources|\.cp-preview|\.cp-source|\.cp-other-source/.test(selector)) return () => SOURCES;
  if (/\.hps-header|\.hps-activity-now|\.hps-trial-left|\.hps-coach-name|\.tw-chat-menu/.test(selector)) return () => PORTAL;
  if (/\.tw-heading|\.tw-run-note/.test(selector)) return () => HEAD;
  if (/^\.tw-workspace$/.test(selector)) return () => WS;
  return shellCtx;
}
const inShell = (ctx) => ctx === shellCtx;

// ─── Inventory and classification ──────────────────────────────────────────────────────────────
// Every font-size in the DEC-29 scope files is classified. LEARNER selectors must compute to
// ≥14px; the others may stay smaller (or are ≥14 anyway) for the reason given.
const NOT_LEARNER = {
  ".hps-composer-hint": "visually hidden (clip-path inset 50%): the keyboard hint is read by screen readers only",
  ".tw-mark": "decorative brand glyph (aria-hidden), 18px",
  '.hps-shell[data-chat-detail="personal"] .hps-assistant-mark': "decorative assistant mark, 15px",
  '.hps-shell[data-chat-detail="personal"] .hps-attachment-remove': "remove glyph (×) with an aria-label, 18px",
  ".hps-preferences > header button": "close glyph (×) with an aria-label, 24px",
  ".tw-source-empty > span": "decorative icon box (aria-hidden) for a 28px SVG",
};
// Unscoped rules in the scope files whose element the classroom chat also renders (header trial
// line, code-block copy status and tool buttons, composer tool captions, citation chips). The
// classroom keeps the literal; chatDetails.css raises each one under the personal shell, and the
// probe below checks that personal-scoped result.
const CLASSROOM_SHARED = {
  ".hps-trial-left": "classroom header shows the trial line too",
  ".hps-copy-status": "code-block copy status (CodeBlock) renders in classroom answers",
  ".hps-tools-menu button small": "classroom composer opens the same tools menu for file attach",
  ".hps-codeblock-tool": "code-block copy and wrap buttons render in classroom answers",
  ".cp-citation-number": "citation chips render in classroom answers (open the system browser there)",
  ".cp-citation-title": "citation chips render in classroom answers",
  ".cp-citation-domain": "citation chips render in classroom answers",
};
// Shared rules in styles.css (classroom and personal chat use the same class names). Those the
// personal chat shell can render are LEARNER here and get a personal-scoped token override in
// chatDetails.css; classroom rendering is out of DEC-29's scope and unchanged.
const SHARED_LEARNER = [
  ".hp-ai-can-do-label",
  ".hps-denial-notice",
  ".hps-attachment-failure, .hps-photo-failure", ".hps-attachment-error-summary",
  ".hps-coach-name", ".hps-header button", ".hps-msg-role", ".hps-user-actions button", ".hps-version-pager", ".hps-version-note",
  ".hps-edit-note", ".hps-cit-chip", ".hps-cit-domain", ".hps-msg-run, .hps-msg-retry", ".hps-naming-btn-ghost", ".hps-thinking-details pre",
  ".hps-code-progress", ".hps-codepill-toggle", ".hps-codepill-body", ".hps-empty-sub", ".hps-chips-label", ".hps-chip-text", ".hps-chip-caption",
  ".hps-error", ".hps-hint", ".hps-hint code", ".hps-input button", ".hps-queued", ".hps-img-note", ".hps-image-preparing", ".hps-attachment-name",
  ".hps-roll-hint", ".hps-roll-original", ".hps-roll-cancel", ".hps-error-banner-title", ".hps-error-banner-msg",
  ".hps-error-banner-retry, .hps-error-banner-dismiss, .hps-error-banner-report", ".hps-error-banner-rid", ".hps-update-banner-title",
  ".hps-update-banner-sub", ".hps-update-banner-notes", ".hps-update-banner-toggle", ".hps-update-banner-install, .hps-update-banner-dismiss",
  ".hps-rehearsal-route, .hps-rehearsal-checklist",
  ".hps-ai-disclosure", ".hps-page-notice", ".hps-element-context", ".hps-stop-notice", ".hps-turn-review", ".hps-tool-log-line", ".hps-effort",
  ".hps-access", ".hps-verify", ".hps-verify-ai", ".hps-publish", ".hps-publish-note, .hps-publish-timing", ".hps-publish-declare legend",
  ".hps-evidence", ".hps-evidence-meta", ".hps-trial-end-card-fact", ".hps-trial-end-card-primary", ".hps-trial-end-card-personal, .hps-trial-end-card-escape",
  ".hps-notify-optin", ".hps-notify-optin-input", ".hps-notify-optin-submit", ".hps-notify-optin-consent", ".hps-notify-optin-withdraw",
  ".hps-recovery-notice", ".hps-recovered", ".hps-page-attachment", ".hps-page-attachment-note", ".hps-file-attach-notice", ".hps-file-attach-error",
  ".hps-input:not([data-expanded]) .hps-tools-menu button",
  // Learner panels the personal shell can also mount (lesson step, goal, evidence and completion,
  // help request, the instructor notice inbox, the trim marker #2079, the offline banner #2076).
  ".hps-context-note",
  ".hps-quote-action", ".hps-quote-note",
  ".hps-offline-banner, .hps-notice-caution",
  ".hps-delegation", ".hps-delegation-stop",
  ".hps-page-card",
  ".hp-mission-week",
  ".hp-rail-lesson-meta, .hp-rail-lesson-note",
  ".hp-goal-heading",
  ".hp-goal-error",
  ".hp-complete-why",
  ".hp-complete-note",
  ".hp-complete-notice",
  ".hp-evidence-verify",
  ".hp-evidence-form label",
  ".hp-evidence-filter",
  ".hp-evidence-empty",
  ".hp-evidence-group h4",
  ".hp-evidence-meta",
  ".hp-evidence-adopted",
  ".hp-evidence-previous",
  ".hp-evidence-diff summary",
  ".hp-evidence-diff-criterion",
  ".hp-evidence-diff-note",
  ".hp-evidence-compare h5",
  ".hp-evidence-compare pre",
  ".hp-evidence-compare small",
  ".hp-evidence-aside h5",
  ".hp-evidence-hint",
  ".hp-inbox-meta",
  ".hp-inbox-link-url",
  ".hp-help-label",
  ".hp-help-consent",
  ".hp-help-modes legend",
];
const SHARED_OUT = {
  ".hps-msg-body": "classroom body (13px); personal chat sets its own body size (checked below)",
  ".hp-ai-can-do-mark": "decorative stroke icon (check / minus, aria-hidden) in a 20px circle; the row's state word carries the state (REQ-STUDIO-UI-POLISH-1)",
  ".hps-queued-cancel": "glyph button (×) with an aria-label; personal gives it a 44px target",
  ".hps-attachment-remove": "glyph button (×) with an aria-label; personal sets 18px",
  ".hps-worlds-label": "classroom world strip (kids-quest cohorts), not rendered in personal chat",
  ".hps-world-name": "classroom world strip, not rendered in personal chat",
  ".hps-runner-say": "classroom runner bar (world cohorts), not rendered in personal chat",
  ".hps-gallery-notice": "classroom world gallery publish, not rendered in personal chat",
  ".hps-fatal-sub": "error boundary screen replaces the whole panel, outside the chat shell (follow-up)",
  ".hps-fatal-detail": "error boundary screen, outside the chat shell (follow-up)",
  ".hps-fatal-btn, .hps-fatal-btn-ghost": "error boundary screen, outside the chat shell (follow-up)",
  ".hps-instructor-band": "instructor-only",
  ".hps-instructor-model-input": "instructor-only",
  ".hps-instructor-model-error": "instructor-only",
  ".hps-voice-progress": "VoicePanel is not mounted by any screen today",
  ".hps-voice-resume": "VoicePanel is not mounted by any screen today",
  ".hps-voice-transcript": "VoicePanel is not mounted by any screen today",
  ".hps-voice-partial-tag": "VoicePanel is not mounted by any screen today",
  ".hps-voice-reference": "VoicePanel is not mounted by any screen today",
  ".hps-voice-info": "VoicePanel is not mounted by any screen today",
  ".hps-voice-compact": "VoicePanel is not mounted by any screen today",
  ".hps-shell:has(> .hp-mission .hp-mission-sentence) > .hp-mission .hp-mission-completion": "classroom mission header (personal chat has none, #1760)",
  ".hp-mission-activity": "classroom mission header (MissionHeader is not rendered in personal chat, #1760)",
  ".hp-mission-acceptance": "classroom mission header (MissionHeader, !personalWorkspace)",
  ".hp-mission-completion": "classroom mission header (MissionHeader, !personalWorkspace)",
  ".hp-mission-resume": "classroom mission header (MissionHeader, !personalWorkspace)",
  ".hp-mission-foot": "classroom mission header (MissionHeader, !personalWorkspace)",
  ".hp-mission-growth": "classroom mission header (MissionHeader, !personalWorkspace)",
  ".hp-mission-goal": "classroom mission header (MissionHeader, !personalWorkspace)",
  ".hp-inbox-quiet .hp-inbox-meta, .hp-inbox-quiet .hp-rail-lesson-note": "quiet inbox on the entry page (StartPage), not the personal chat",
  ".hp-inbox-quiet .hp-inbox-link-url": "quiet inbox on the entry page (StartPage), not the personal chat",
  ".hps-activity-header": "naming screen line outside the chat shell; raised by .tw-workspace .hps-activity-header in chatDetails.css (probed below)",
};

const ENVS = [1280, 1000, 690, 600, 380, 320].flatMap((w) => [900, 480].map((h) => ({ w, h, forced: false, reduce: false })));
const SCALE_ENVS = [{ w: 1280, h: 900, forced: false, reduce: false }, { w: 380, h: 480, forced: false, reduce: false }];
// CGP-SHELL-R-017: a start-page size is "<token> + the text-size step"; its base (step 0) size is the token.
const pxOf = (v) => { const m = /^(\d*\.?\d+)px$/.exec(v.trim()) ?? /^calc\((\d*\.?\d+)px \+ var\(--hp-font-step\)\)$/.exec(v.trim()); return m ? +m[1] : null; };


// The winning declaration of `prop` on the last element of `descs` (inherited properties walk up).
const INHERITED = new Set(["white-space"]);
function declOf(rules, descs, env, prop) {
  const chain = [{ tag: "html", classes: new Set(), attrs: new Map(), root: true, desc: "html" }, ...descs.map(element)];
  const live = rules.filter((r) => mediaOk(r.media, env));
  for (let ci = chain.length - 1; ci >= 0; ci--) {
    let best = null;
    for (const r of live) {
      const spec = r.selectors.filter((sel) => matchesAt(sel, chain, ci)).map((sel) => sel.spec).sort((x, y) => y - x)[0];
      if (spec === undefined) continue;
      r.decls.forEach((d, di) => { if (d.prop === prop) { const key = [d.important ? 1 : 0, spec, r.order, di]; if (!best || beats(key, best.key)) best = { key, value: d.value, rule: r.text }; } });
    }
    if (best || !INHERITED.has(prop)) return best;
  }
  return null;
}
// flex-shrink from either the `flex` shorthand or the longhand, whichever wins the cascade.
function flexShrink(rules, descs, env) {
  const short = declOf(rules, descs, env, "flex"), long = declOf(rules, descs, env, "flex-shrink");
  const fromShort = short && (/^none$/.test(short.value) ? 0 : /^\S+\s+(\S+)/.exec(short.value) ? +/^\S+\s+(\S+)/.exec(short.value)[1] : 1);
  if (short && (!long || beats(short.key, long.key))) return fromShort;
  return long ? +long.value : 1;
}
// `trace`, when given, receives one entry per case the sweep checks (chain, viewport, text size, floor).
function check(files, { typeOnly = false, trace = null } = {}) {
  const findings = [];
  const envName = (e) => `${e.w}x${e.h}`;
  const note = (kind, label, descs, env, size, floor) => { if (trace) trace.push({ kind, label, chain: descs.join(" > "), env, size, floor }); };
  const rules = loadRules(files);
  const fontRules = (f) => rules.filter((r) => r.file === f && !r.media.some((m) => /forced-colors/.test(m)) && r.decls.some((d) => d.prop === "font-size"));

  // 1. Tokens exist with DES-CGP-DS-09 values and are declared where the text-size step is set.
  const tokenRule = rules.find((r) => r.file === "tokens.css" && r.media.length === 0 && r.decls.some((d) => d.prop === "--hp-font-caption"));
  const tokens = Object.fromEntries((tokenRule?.decls ?? []).map((d) => [d.prop, d.value]));
  for (const [name, want] of Object.entries(TOKENS)) if (tokens[name] !== want) findings.push(`tokens.css: ${name} is ${tokens[name] ?? "missing"}, want ${want}`);
  if (tokenRule && !/(^|, )\.hps-shell(,|$)/.test(tokenRule.text)) findings.push(`tokens.css: size tokens are declared on "${tokenRule?.text}", not also on .hps-shell, so the text-size step set on the shell cannot reach them`);
  const stepRoot = rules.find((r) => r.file === "tokens.css" && r.text === ":root" && r.decls.some((d) => d.prop === "--hp-font-step"));
  if (stepRoot?.decls.find((d) => d.prop === "--hp-font-step")?.value !== "0px") findings.push("tokens.css: :root { --hp-font-step: 0px } missing");
  for (const [size, step] of Object.entries(STEPS)) {
    if (!step) continue;
    // CGP-SHELL-R-017: the step is set on every chat shell (personal and classroom), not the personal one only.
    const sel = `.hps-shell[data-text-size="${size}"]`;
    const r = rules.find((x) => x.file === "chatDetails.css" && x.text === sel && x.decls.some((d) => d.prop === "--hp-font-step"));
    if (r?.decls.find((d) => d.prop === "--hp-font-step").value !== `${step}px`) findings.push(`chatDetails.css: ${sel} { --hp-font-step: ${step}px } missing`);
  }

  // 2. Every font-size in the scope files is classified, and learner text is a token.
  const probes = [];
  for (const f of PERSONAL_FILES) for (const r of fontRules(f)) for (const s of r.selectors) {
    const sel = s.text;
    const d = r.decls.find((x) => x.prop === "font-size");
    if (NOT_LEARNER[sel]) continue;
    if (!CLASSROOM_SHARED[sel] && !/^var\(--hp-font-[a-z]+\)$/.test(d.value) && !(sel.includes("[data-text-size=") && /var\(--hp-font/.test(d.value))) findings.push(`${f}: ${sel} { font-size: ${d.value} } is learner text without a --hp-font-* token`);
    if (/:(hover|focus|active|disabled)/.test(sel)) continue;
    probes.push({ label: `${f}: ${sel}`, ctx: contextOf(sel), chain: chainOf(sel) });
  }
  // 3. Every rule in the shared files (styles.css, start.css) that can set a size below 14px, whatever
  // its prefix (.hps-, .hp-, plain elements), is classified; learner ones are probed in context. A
  // size below the floor is a px value under 14 or an em/% value under 1 (smaller than its parent).
  // Only rules whose every selector is a start-page (.studio-*) selector skip the list: StartPage is
  // its own surface, not the personal chat.
  const listed = new Set([...SHARED_LEARNER, ...Object.keys(SHARED_OUT)]);
  const small = (v) => { const px = pxOf(v); if (px !== null) return px < FLOOR; const m = /^(\d*\.?\d+)(em|%)$/.exec(v.trim()); return m ? +m[1] / (m[2] === "%" ? 100 : 1) < 1 : false; };
  for (const f of SHARED_FILES) for (const r of fontRules(f)) {
    const v = r.decls.find((d) => d.prop === "font-size").value;
    if (!small(v) || r.selectors.every((x) => /^\.studio-/.test(x.text))) continue;
    if (!listed.has(r.text)) findings.push(`${f}: ${r.text} sets ${v} and is not classified (SHARED_LEARNER or SHARED_OUT)`);
  }
  for (const sel of listed) if (!SHARED_FILES.some((f) => fontRules(f).some((r) => r.text === sel))) findings.push(`styles.css: classified selector "${sel}" no longer sets a font-size (stale inventory)`);
  for (const text of SHARED_LEARNER) for (const s of splitTop(text, ",")) probes.push({ label: `styles.css: ${s}`, ctx: contextOf(s), chain: chainOf(s) });
  probes.push(...EXTRA_PROBES);

  // 4. Every probe computes to ≥14px at every viewport, and shell probes follow the text-size step.
  // (CGP-DS-D-005 controls run with typeOnly: they leave sizes alone, and this sweep is the slow part.)
  for (const p of typeOnly ? [] : probes) {
    for (const env of ENVS) {
      note("floor", p.label, [...p.ctx("base"), ...p.chain], envName(env), "base", `${FLOOR}px`);
      const got = compute(rules, [...p.ctx("base"), ...p.chain], env);
      if (got.px < FLOOR) { findings.push(`${p.label} computes to ${got.px}px at ${env.w}x${env.h} (${got.file}: ${got.rule} { font-size: ${got.value} })`); break; }
    }
    if (!inShell(p.ctx)) continue;
    scale: for (const env of SCALE_ENVS) {
      const base = compute(rules, [...p.ctx("base"), ...p.chain], env).px;
      for (const [size, step] of Object.entries(STEPS)) {
        if (!step) continue;
        note("step", p.label, [...p.ctx(size), ...p.chain], envName(env), size, `base+${step}px`);
        const got = compute(rules, [...p.ctx(size), ...p.chain], env);
        if (Math.abs(got.px - (base + step)) > 0.01) { findings.push(`${p.label} at ${size} is ${got.px}px, want ${base}+${step} (does not follow the text-size step; ${got.file}: ${got.rule})`); break scale; }
      }
    }
  }
  // 6. CGP-DS-D-005 (DES-CGP-DS-09) — the rest of the learner scale on the personal workspace.
  //  a. In the scope files every weight, tracking and line-height is a token: two weights, Hangul
  //     tracking 0, label or prose leading.
  const TOKEN_OF = { "font-weight": /^var\(--hp-weight-(regular|strong)\)$/, "letter-spacing": /^var\(--hp-tracking-hangul\)$/, "line-height": /^var\(--hp-leading-(label|prose)\)$/ };
  for (const f of PERSONAL_FILES) for (const r of rules.filter((x) => x.file === f && !x.media.some((m) => /forced-colors/.test(m)))) for (const d of r.decls) {
    if (!TOKEN_OF[d.prop] || TOKEN_OF[d.prop].test(d.value)) continue;
    if (r.selectors.every((x) => TYPE_EXEMPT[x.text])) continue;
    findings.push(`${f}: ${r.text} { ${d.prop}: ${d.value} } is not a learner-scale token`);
  }
  //  b. Shared rules (classroom and personal use the same classes) that set an off-scale size, a
  //     third weight, any tracking or a label leading under 1.5 are probed in the personal context, unless classified
  //     as not rendered there.
  const typeProbes = [];
  const offScale = (d) => {
    if (d.prop === "font-size") { const px = pxOf(d.value); return px !== null ? !SCALE.includes(px) : /^\d*\.?\d+(em|%)$/.test(d.value.trim()) && d.value.trim() !== "1em" && d.value.trim() !== "100%"; }
    if (d.prop === "font-weight") return !/^(400|600|normal|inherit|var\(--hp-weight-(regular|strong)\))$/.test(d.value);
    if (d.prop === "letter-spacing") return !/^(0|normal|inherit|var\(--hp-tracking-hangul\))$/.test(d.value);
    if (d.prop === "line-height") { const n = /^(\d*\.?\d+)$/.exec(d.value); return n ? +n[1] < 1.5 : !/^(normal|inherit|var\(--hp-leading-(label|prose)\))$/.test(d.value); }
    return false;
  };
  const typeListed = new Set();
  for (const f of SHARED_FILES) for (const r of rules.filter((x) => x.file === f && !x.media.some((m) => /forced-colors/.test(m)))) {
    if (!r.decls.some(offScale) || r.selectors.every((x) => /^\.studio-/.test(x.text))) continue;
    for (const sel of r.selectors) {
      if (/^\.studio-/.test(sel.text)) continue;
      if (TYPE_SHARED_OUT[sel.text]) { typeListed.add(sel.text); continue; }
      if (SHARED_OUT[r.text] || SHARED_OUT[sel.text]) continue; // classified by the size inventory above
      if (/:(hover|focus|active|disabled)/.test(sel.text)) continue;
      typeProbes.push({ label: `${f}: ${sel.text}`, ctx: contextOf(sel.text), chain: chainOf(sel.text) });
    }
  }
  for (const sel of Object.keys(TYPE_SHARED_OUT)) if (!typeListed.has(sel)) findings.push(`styles.css: TYPE_SHARED_OUT "${sel}" no longer sets an off-scale weight, tracking or leading (stale inventory)`);
  //  c. Every learner probe on the workspace (and the two approval dialogs drawn over it) computes
  //     to a scale size, weight 400 or 600, tracking 0 and a line-height of at least 1.5. `normal`
  //     (about 1.2) passes only where the user agent resets a form control, which centres one line.
  const workspace = (p) => p.ctx("base").includes("div.tw-workspace");
  const TYPE_ENVS = [ENVS[0], ENVS.find((e) => e.w === 320)];
  const typeChecked = [...probes.filter(workspace), ...PROSE_PROBES, ...HEADING_PROBES, ...BARE_PROBES, ...DIALOG_PROBES, ...typeProbes.filter(workspace)];
  for (const p of typeChecked) {
    for (const env of TYPE_ENVS) {
      note("type", p.label, [...p.ctx("base"), ...p.chain], envName(env), "base", "scale 14/16/18/22/28, weight 400/600, tracking 0, leading 1.5");
      const t = typeOf(rules, [...p.ctx("base"), ...p.chain], env);
      const bad = [];
      if (!SCALE.includes(Math.round(t.px * 100) / 100)) bad.push(`size ${t.px}px is off the 14/16/18/22/28 scale`);
      if (t.weight !== 400 && t.weight !== 600) bad.push(`weight ${t.weight} (${t.from["font-weight"]})`);
      if (t.tracking !== 0) bad.push(`letter-spacing ${t.tracking}px (${t.from["letter-spacing"]})`);
      if (t.leading === null && !/^user agent: (button|input|textarea|select) /.test(t.from["line-height"])) bad.push(`line-height normal (about 1.2) under the 1.5 label leading (${t.from["line-height"]})`);
      else if (t.leading !== null && t.leading < 1.5 - 1e-9) bad.push(`line-height ${+t.leading.toFixed(3)} under the 1.5 label leading (${t.from["line-height"]})`);
      if (bad.length) { findings.push(`${p.label} at ${env.w}px: ${bad.join("; ")}`); break; }
    }
  }
  //  d. Hangul prose (answers, the learner's own bubble, the greeting, source detail) reads at
  //     1.65-1.75 at every text size.
  for (const p of PROSE_PROBES) for (const size of Object.keys(STEPS)) {
    note("prose", p.label, [...p.ctx(size), ...p.chain], envName(ENVS[0]), size, "leading 1.65-1.75");
    const t = typeOf(rules, [...p.ctx(size), ...p.chain], ENVS[0]);
    if (t.leading === null || t.leading < 1.65 - 1e-9 || t.leading > 1.75 + 1e-9) { findings.push(`${p.label} at ${size}: prose line-height ${t.leading === null ? "normal" : +t.leading.toFixed(3)}, want 1.65-1.75 (${t.from["line-height"]})`); break; }
  }

  // 5. The narrow task heading (390px sidebar). Text there that cannot wrap must either give way with
  // an ellipsis and a title that carries the full text, or be a short fixed label; the trial count
  // never gives way (TUX-SP-13B).
  const narrow = { w: 390, h: 800, forced: false, reduce: false };
  for (const h of HEADER_TEXT) {
    const descs = [...h.ctx, ...h.chain];
    note("header", h.label, descs, envName(narrow), "base", "nowrap gives way");
    const ws = declOf(rules, descs, narrow, "white-space")?.value ?? "normal";
    const ellipsis = declOf(rules, descs, narrow, "text-overflow")?.value === "ellipsis";
    const shrink = flexShrink(rules, descs, narrow);
    if (h.keepWhole) { if (shrink !== 0) findings.push(`header: ${h.label} can shrink at 390px (flex-shrink ${shrink}); the count must stay whole`); continue; }
    if (ws !== "nowrap") continue;
    if (ellipsis) { if (!h.titled.test(files[h.tsx] ?? "")) findings.push(`header: ${h.label} is nowrap with an ellipsis but its markup has no title carrying the full text`); continue; }
    if (!h.shortFixed) findings.push(`header: ${h.label} is nowrap and cannot give way at 390px; it pushes the trial count or the task title into an ellipsis`);
  }
  // 7. CGP-DS-R-008 in the classroom seat (DEC-29b, Jay 2026-11-03): every rule in a file the classroom
  //    shell loads that can set a size below 14px, whatever its prefix, is classified; classroom learner
  //    selectors compute to >=14px inside the classroom shell (a shell without data-chat-detail="personal")
  //    at every viewport, and the classroom message body is the 16px body step.
  const classroomProbes = [];
  for (const f of CLASSROOM_FILES) for (const r of fontRules(f)) {
    const v = r.decls.find((d) => d.prop === "font-size").value;
    if (!small(v)) continue;
    for (const s of r.selectors) {
      const sel = s.text;
      if (/^\.studio-/.test(sel) || /\[data-chat-detail="personal"\]|\.tw-/.test(sel)) continue;
      if (CLASSROOM_OUT[sel]) continue;
      if (/:(hover|focus|active|disabled)/.test(sel)) continue;
      classroomProbes.push({ label: `classroom ${f}: ${sel}`, chain: chainOf(sel.replace(/^\.hps-shell(:[\w-]+\([^)]*\))*\s*>?\s*/, "")) });
    }
  }
  for (const sel of Object.keys(CLASSROOM_OUT)) if (!CLASSROOM_FILES.some((f) => fontRules(f).some((r) => r.selectors.some((s) => s.text === sel) && small(r.decls.find((d) => d.prop === "font-size").value)))) findings.push(`classroom: CLASSROOM_OUT "${sel}" no longer sets a size below 14px (stale inventory)`);
  classroomProbes.push(...CLASSROOM_PROBES);
  for (const p of typeOnly ? [] : classroomProbes) for (const env of ENVS) {
    note("classroom", p.label, [...(p.ctx ?? ROOM), ...p.chain], envName(env), "base", `${FLOOR}px`);
    const got = compute(rules, [...(p.ctx ?? ROOM), ...p.chain], env);
    if (got.px < FLOOR) { findings.push(`${p.label} computes to ${got.px}px at ${env.w}x${env.h} (${got.file}: ${got.rule} { font-size: ${got.value} })`); break; }
  }
  if (!typeOnly) for (const env of ENVS) {
    note("body", "classroom message body", [...ROOM, "div.hps-messages", "div.hps-msg.hps-msg-assistant", "div.hps-msg-body.hps-prose"], envName(env), "base", "16px");
    const body = compute(rules, [...ROOM, "div.hps-messages", "div.hps-msg.hps-msg-assistant", "div.hps-msg-body.hps-prose"], env).px;
    if (body !== 16) { findings.push(`classroom message body is ${body}px at ${env.w}x${env.h}, want 16px`); break; }
  }
  return { findings, probes: probes.length, classroomProbes: classroomProbes.length, typeChecked: typeChecked.length, rules };
}

const TOKENS = {
  "--hp-font-caption": "calc(14px + var(--hp-font-step))",
  "--hp-font-body": "calc(16px + var(--hp-font-step))",
  "--hp-font-lead": "calc(18px + var(--hp-font-step))",
  "--hp-leading-label": "1.5",
  "--hp-leading-prose": "1.65",
  "--hp-font-title": "calc(22px + var(--hp-font-step))",
  "--hp-font-display": "calc(28px + var(--hp-font-step))",
  "--hp-weight-regular": "400",
  "--hp-weight-strong": "600",
  "--hp-tracking-hangul": "0",
};
// CGP-DS-D-005 — the five sizes of DES-CGP-DS-09 (at the base text size; the step adds to each).
const SCALE = [14, 16, 18, 22, 28];
// Not learner text: the brand wordmark is a Latin logo ("HypeProof") and its mark is aria-hidden.
const TYPE_EXEMPT = {
  ".tw-brand": "Latin wordmark (HypeProof), logo typography, not Hangul learner text",
  ".tw-mark": "decorative brand glyph (aria-hidden)",
};
// Shared rules with an off-scale weight, tracking or leading that the personal workspace never draws.
const TYPE_SHARED_OUT = {
  ".hps-naming-emoji": "decorative emoji on the naming screen (aria-hidden), line-height 1 boxes the glyph",
  ".hps-world-emoji": "classroom world strip, not rendered in personal chat",
  ".hps-world-name": "classroom world strip, not rendered in personal chat",
  ".hps-runner-face": "classroom runner bar (world cohorts), not rendered in personal chat",
  ".hps-runner-say": "classroom runner bar (world cohorts), not rendered in personal chat",
  ".hps-queued-cancel": "glyph button (×) with an aria-label (DEC-29 exempts glyph-only buttons)",
  ".hps-attachment-remove": "glyph button (×) with an aria-label (DEC-29 exempts glyph-only buttons)",
  ".hps-roll-probe": "off-screen measuring probe for the rolling hint (aria-hidden, never seen)",
  ".hps-error-banner-icon": "decorative status icon box (aria-hidden)",
  ".hps-update-banner-icon": "decorative status icon box (aria-hidden)",
  ".hp-ai-can-do-mark": "decorative stroke icon (aria-hidden); the row's state word carries the state",
  ".hp-mission-sentence": "classroom mission header (MissionHeader, !personalWorkspace)",
  ".hps-instructor-model": "instructor-only",
  ".hps-voice-head h2": "VoicePanel is not mounted by any screen today",
  ".hps-voice-status-text": "VoicePanel is not mounted by any screen today",
  ".hp-mission-goal-label": "classroom mission header (MissionHeader, !personalWorkspace)",
  ".hps-fatal-icon": "error boundary screen icon (aria-hidden), outside the chat shell",
};
// Markdown an answer can carry. Headings take the scale's upper steps, all of it two weights.
const answerCtx = (size) => [...shellCtx(size), "div.hps-messages", "div.hps-msg.hps-msg-assistant", "div.hps-msg-body.hps-prose"];
const HEADING_PROBES = [
  ...["h1", "h2", "h3", "h4", "h5", "h6"].map((h) => ({ label: `answer ${h}`, ctx: answerCtx, chain: [h] })),
  { label: "answer strong", ctx: answerCtx, chain: ["p", "strong"] },
  { label: "answer b", ctx: answerCtx, chain: ["p", "b"] },
  { label: "answer table header cell", ctx: answerCtx, chain: ["table", "thead", "tr", "th"] },
  { label: "answer link", ctx: answerCtx, chain: ["p", "a"] },
  { label: "answer emphasis", ctx: answerCtx, chain: ["p", "em"] },
  { label: "answer inline code", ctx: answerCtx, chain: ["p", "code"] },
];
// Elements with a user-agent weight, and plain text, in every region of the workspace: a component
// that drops a bare <strong>, <h3> or <th> anywhere is caught even without a rule of its own.
const REGIONS = [["rail", () => RAIL], ["heading", () => HEAD], ["chat header", () => PORTAL], ["sources", () => SOURCES], ["chat shell", shellCtx], ["conversation (naming screen)", () => [...MAIN, "div.tw-conversation"]]];
const BARE_PROBES = REGIONS.flatMap(([where, ctx]) => ["h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "th", "p", "span", "li", "label", "legend", "summary"].map((tag) => ({ label: `bare <${tag}> in the ${where}`, ctx, chain: tag === "th" ? ["table", "tr", "th"] : tag === "li" ? ["ul", "li"] : [tag] })));
// The write and outbound approval dialogs are drawn at the page root, outside the workspace, in
// both seats (App.tsx), so they carry their own leading and weights.
const DIALOG_PROBES = [
  { label: "write approval title", ctx: () => PAGE, chain: ["dialog.hps-write-approval", "h2"] },
  { label: "write approval file chip", ctx: () => PAGE, chain: ["dialog.hps-write-approval", "ul.hps-write-files", "li", "span.hps-write-chip"] },
  { label: "write approval text", ctx: () => PAGE, chain: ["dialog.hps-write-approval", "p"] },
  { label: "outbound recipient (strong)", ctx: () => PAGE, chain: ["dialog.hps-outbound", "fieldset", "legend", "strong"] },
  { label: "outbound excluded heading", ctx: () => PAGE, chain: ["dialog.hps-outbound", "section", "h3"] },
  { label: "outbound text", ctx: () => PAGE, chain: ["dialog.hps-outbound", "p"] },
];
// Hangul prose: line-height 1.65-1.75 (DES-CGP-DS-09 "Body line-height ≥1.6").
const PROSE_PROBES = [
  { label: "answer paragraph", ctx: answerCtx, chain: ["p"] },
  { label: "answer list item", ctx: answerCtx, chain: ["ul", "li"] },
  { label: "answer quote", ctx: answerCtx, chain: ["blockquote", "p"] },
  { label: "answer table cell", ctx: answerCtx, chain: ["table", "tbody", "tr", "td"] },
  { label: "learner bubble", ctx: (size) => [...shellCtx(size), "div.hps-messages", "div.hps-msg.hps-msg-user"], chain: ["div.hps-msg-body"] },
  { label: "empty-chat greeting", ctx: (size) => [...shellCtx(size), "div.hps-messages", "div.hps-empty"], chain: ["p.hps-empty-greeting"] },
  { label: "source detail paragraph", ctx: () => SOURCES, chain: ["div.tw-source-detail", "p"] },
];
// Elements whose size the scope files set through another selector or inherit (no own rule here).
const EXTRA_PROBES = [
  { label: "denial source", ctx: shellCtx, chain: ["div.hps-denial-notice", "div", "span.hps-denial-source"] },
  { label: "denial text", ctx: shellCtx, chain: ["div.hps-denial-notice", "div", "p"] },
  { label: "denial action", ctx: shellCtx, chain: ["div.hps-denial-notice", "button"] },
  { label: "personal assistant prose paragraph (inherits the body)", ctx: shellCtx, chain: ["div.hps-messages", "div.hps-msg.hps-msg-assistant", "div.hps-msg-body.hps-prose", "p"] },
  { label: "personal user bubble", ctx: shellCtx, chain: ["div.hps-messages", "div.hps-msg.hps-msg-user", "div.hps-msg-body"] },
  { label: "personal composer textarea", ctx: shellCtx, chain: ["footer.hps-input-area", "div.hps-input", "textarea"] },
  { label: "팀 브레인에 정리하기 answer action (CGP-KNOW-R-004)", ctx: shellCtx, chain: ["div.hps-messages", "div.hps-msg.hps-msg-assistant", "div.hps-answer-actions", "button.hps-answer-wiki.hps-answer-action", "span"] },
  { label: "long-step hint text (REQ-STUDIO-LONG-STEP-HINT)", ctx: shellCtx, chain: ["div.hps-messages", "section.hps-long-step", "span.hps-long-step-text"] },
  { label: "long-step hint 멈추기 (REQ-STUDIO-LONG-STEP-HINT)", ctx: shellCtx, chain: ["div.hps-messages", "section.hps-long-step", "span.hps-long-step-offer", "button.hps-long-step-stop"] },
  { label: "citation chip in an answer (cp-citation, inherits)", ctx: shellCtx, chain: ["div.hps-messages", "div.hps-msg.hps-msg-assistant", "div.cp-rack", "span", "button.cp-citation"] },
  { label: "tools menu item in the expanded composer", ctx: shellCtx, chain: ['div.hps-input[data-expanded="true"]', "div.hps-composer-tools", "div.hps-tools-menu", "button"] },
  { label: "text-size picker label in 대화 설정", ctx: shellCtx, chain: ["dialog.hps-preferences", "div.hps-preferences-body", "fieldset.hps-text-size", "label", "span"] },
  { label: "AI-can-do card note (지금 연결된 활동에서 정해진 범위예요.)", ctx: shellCtx, chain: ["details.hp-rail-lesson.hp-ai-can-do", "p.hp-rail-lesson-note"] },
  { label: "AI-can-do summary count (4가지 · 자세히)", ctx: shellCtx, chain: ["details.hp-rail-lesson.hp-ai-can-do", "summary", "span.hp-ai-can-do-count"] },
  { label: "AI-can-do row label", ctx: shellCtx, chain: ["details.hp-rail-lesson.hp-ai-can-do", "ul", "li", "span.hp-ai-can-do-label"] },
  { label: "AI-can-do row state word (해요 / 안 해요)", ctx: shellCtx, chain: ["details.hp-rail-lesson.hp-ai-can-do", "ul", "li", "span.hp-ai-can-do-state"] },
  { label: "personal access notice (이용권 상태를 확인해 주세요.)", ctx: shellCtx, chain: ["footer.hps-input-area", "div.hps-notice-caution.hps-access-attention", "span"] },
  { label: "naming screen activity line (outside the shell)", ctx: () => [...MAIN, "div.tw-conversation"], chain: ["div.hps-activity-header"] },
  { label: "task rail title", ctx: () => RAIL, chain: ["ul.tw-task-list", "li", "button.tw-task", "span.tw-task-title"] },
  { label: "task rail count in the heading", ctx: () => RAIL, chain: ["div.tw-rail-heading", "span"] },
  { label: "source list title (h3 that is also .tw-source-list-title)", ctx: () => SOURCES, chain: ["h3.tw-source-list-title"] },
  { label: "source preview policy line", ctx: () => SOURCES, chain: ["div.tw-source-detail.cp-preview", "p.tw-source-policy"] },
  { label: "task title in the heading at 320px", ctx: () => HEAD, chain: ["h1", "button.tw-title-button"] },
  // REQ-STUDIO-PREVIEW-RECOVERY — the preview failure line, its one action and the folded detail (styles.css, shared).
  { label: "preview recovery cause line", ctx: shellCtx, chain: ["div.hps-preview-recovery", "p.hps-preview-recovery-text"] },
  { label: "preview recovery action (다시 켜기 / 파일 목록 보기 / 다시 시도)", ctx: shellCtx, chain: ["div.hps-preview-recovery", "button.hps-preview-recovery-action"] },
  { label: "preview recovery 자세히 detail", ctx: shellCtx, chain: ["div.hps-preview-recovery", "details.hps-preview-recovery-detail", "code"] },
  { label: "preview recovery 'did not run' line", ctx: shellCtx, chain: ["div.hps-preview-recovery", "p.hps-preview-recovery-note"] },
  { label: "preview recovery standalone 'did not run' line", ctx: shellCtx, chain: ["p.hps-preview-recovery.hps-preview-recovery-solo"] },
  // REQ-KNOW-09 (CGP-KNOW-R-006 fix 1) — the classroom help preview's "포함하지 않는 것" line is the disclosure itself:
  // body size, not the 12px .hp-inbox-meta caption DEC-29 still allows in the classroom.
  { label: "classroom help preview exclusion line (포함하지 않는 것)", ctx: () => PAGE, chain: ["div.hps-shell", "details.hp-inbox.hp-rail-lesson.hp-help", "section.hp-help-preview", "p.hp-outbound-excluded"] },
];

// CGP-DS-R-008 classroom seat (DEC-29b). The classroom chat is ChatPanel without the personal workspace:
// App → div.hps-shell with no data-chat-detail. Files of the separate automation and local-review
// surfaces (their own webview entry points) and the personal-only files are not loaded by it.
const ROOM = [...PAGE, "div.hps-shell"];
// The personal files are loaded by the classroom too; only their personal-scoped and .tw-* rules are skipped below.
const CLASSROOM_FILES = ORDER.filter((f) => !["tokens.css", "AutomationPanel.css", "localReview.css"].includes(f));
const CLASSROOM_OUT = {
  ".hp-inbox-quiet .hp-inbox-meta": "quiet inbox on the entry page (StartPage), not the classroom chat",
  ".hp-inbox-quiet .hp-rail-lesson-note": "quiet inbox on the entry page (StartPage), not the classroom chat",
  ".hp-inbox-quiet .hp-inbox-link-url": "quiet inbox on the entry page (StartPage), not the classroom chat",
  ".hps-msg-body": "base 13px; the classroom shell sets the 16px body step (checked below)",
  ".hp-ai-can-do-mark": "decorative stroke icon (aria-hidden); the row's state word carries the state",
  ".hps-queued-cancel": "glyph button (×) with an aria-label (DEC-29 exempts glyph-only buttons)",
  ".hps-attachment-remove": "glyph button (×) with an aria-label (DEC-29 exempts glyph-only buttons)",
  ".hps-fatal-sub": "error boundary screen (ChatErrorBoundary, bare shell in both seats); its own 11-13px rules stay (follow-up)",
  ".hps-fatal-detail": "error boundary screen, own rule (follow-up)",
  ".hps-fatal-btn": "error boundary screen, own rule (follow-up)",
  ".hps-fatal-btn-ghost": "error boundary screen, own rule (follow-up)",
  ".hps-composer-hint": "visually hidden keyboard hint (DEC-29 exempts visually hidden text)",
  ".hps-instructor-band": "instructor-only",
  ".hps-instructor-model-input": "instructor-only",
  ".hps-instructor-model-error": "instructor-only",
  ".hps-voice-progress": "VoicePanel is not mounted by any screen today",
  ".hps-voice-resume": "VoicePanel is not mounted by any screen today",
  ".hps-voice-transcript": "VoicePanel is not mounted by any screen today",
  ".hps-voice-partial-tag": "VoicePanel is not mounted by any screen today",
  ".hps-voice-info": "VoicePanel is not mounted by any screen today",
};
// Classroom elements whose size comes from an inherited or personal-file rule (no own sub-14px rule).
const CLASSROOM_PROBES = [
  { label: "classroom mission completion line (compact-height layout, :has rule)", ctx: [...PAGE, "div.hps-shell[data-test-has=mission]"], chain: ["header.hp-mission", "ul.hp-mission-completion"] },
  { label: "classroom CTA (inherits the shell)", chain: ["header.hp-mission", "div.hp-mission-actions", "button.hp-cta-quiet"] },
  { label: "classroom bare paragraph (inherits the shell)", chain: ["div.hps-messages", "p"] },
  { label: "classroom answer paragraph", chain: ["div.hps-messages", "div.hps-msg.hps-msg-assistant", "div.hps-msg-body.hps-prose", "p"] },
  { label: "classroom header trial line", chain: ["header.hps-header", "span.hps-trial-left"] },
  { label: "classroom code-block copy status", chain: ["div.hps-messages", "div.hps-codeblock", "span.hps-copy-status"] },
  { label: "classroom tools menu caption", chain: ["footer.hps-input-area", "div.hps-input", "div.hps-tools-menu", "button", "small"] },
  { label: "classroom citation chip title", chain: ["div.hps-messages", "div.cp-rack", "button.cp-citation", "span.cp-citation-title"] },
  { label: "classroom citation chip domain", chain: ["div.hps-messages", "div.cp-rack", "button.cp-citation", "span.cp-citation-domain"] },
  { label: "classroom help preview exclusion line", chain: ["details.hp-inbox.hp-rail-lesson.hp-help", "section.hp-help-preview", "p.hp-outbound-excluded"] },
];

// Learner text in the task heading. `titled` matches the element's own title attribute in its
// component (the fallback for an ellipsis); `shortFixed` marks short labels allowed to stay rigid.
const HEADER_TEXT = [
  { label: "task title button", ctx: HEAD, chain: ["h1", "button.tw-title-button"], tsx: "TaskWorkspace.tsx", titled: /className="tw-title-button" data-hp-tooltip=\{`[^`]*\$\{active\?\.title/ },
  { label: "run note (승인 기다리는 중 / 작업 중)", ctx: HEAD, chain: ["span.tw-run-note"] },
  { label: "current activity", ctx: PORTAL, chain: ["span.hps-activity-now"], tsx: "ChatPanel.tsx", titled: /className="hps-activity-now" aria-label="현재 활동" data-hp-tooltip=\{`\$\{kind\} · \$\{config\.activity\.name\}`\}/ },
  { label: "trial remaining count", ctx: PORTAL, chain: ["span.hps-trial-left"], keepWhole: true },
  { label: "sources toggle (자료 N)", ctx: HEAD, chain: ["button.tw-quiet.tw-sources-toggle"], shortFixed: true },
  { label: "rail toggle (☰)", ctx: HEAD, chain: ["button.tw-rail-toggle.tw-quiet"], shortFixed: true },
];

// ─── Run on the real files ─────────────────────────────────────────────────────────────────────
let realCache;
export function loadReal() {
if (realCache) return realCache;
const cssFiles = readdirSync(SRC).filter((n) => n.endsWith(".css") && n !== "designTokens.css").sort();
assert.deepEqual(cssFiles, [...ORDER].sort(), "every rule-bearing webview CSS file is in the bundle order list (canonical static aliases are expanded by readDesignFile)");
realCache = { ...Object.fromEntries(ORDER.map((f) => [f, read(f)])), "TaskWorkspace.tsx": read("TaskWorkspace.tsx"), "ChatPanel.tsx": read("ChatPanel.tsx") };
return realCache;
}

// Emulator self-checks on known cascade facts (fail loudly if the model drifts from the CSS).
function selfChecks(real) {
{
  const rules = loadRules(real);
  const env = { w: 1280, h: 900, forced: false, reduce: false };
  assert.equal(compute(rules, ["body"], env).px, 13, "body is the VS Code 13px");
  assert.ok(compute(rules, [...WS], env).px >= 14, "task workspace base is at least 14px");
  // .tw-conversation .hps-msg-body (0,2,0) loses to the personal body rule (0,3,0).
  assert.equal(compute(rules, [...shellCtx("base"), "div.hps-msg", "div.hps-msg-body"], env).px, 16, "personal body is 16px");
  assert.equal(compute(rules, [...shellCtx("xlarge"), "div.hps-msg", "div.hps-msg-body"], env).px, 20, "personal body at 아주 크게 is 20px");
  // Classroom (no personal shell): the role line rises from 11px to the caption step (DEC-29b).
  assert.equal(compute(rules, [...PAGE, "div.hps-shell", "div.hps-msg", "div.hps-msg-role"], env).px, 14, "classroom role line is the 14px caption step");
}

// CGP-AGENT-D-002: the capability label is body-sized in both seats, even at 320px.
const capabilityRules = loadRules(real);
for (const personal of [true, false]) for (const w of [320, 800, 1420]) {
  const ctx = personal ? shellCtx("base") : ["body", "div.hps-shell"];
  const label = compute(capabilityRules, [...ctx, "details.hp-rail-lesson.hp-ai-can-do", "ul", "li", "span.hp-ai-can-do-label"], { w, h: 900, forced: false, reduce: false });
  assert.equal(label.px, 16, `capability label at ${w}px personal=${personal}`);
}
// Structural CSS checks supplement the rendered-row test. Actual geometry is a browser check.
const cardRule = selector => capabilityRules.find(r => r.text === selector);
const cardProperty = (selector, prop) => cardRule(selector)?.decls.find(d => d.prop === prop)?.value;
assert.equal(cardProperty(".hp-ai-can-do li", "min-height"), "44px", "capability row height floor");
assert.equal(cardProperty(".hp-ai-can-do ul", "grid-template-columns"), "minmax(0, 1fr)", "one shrinkable column");
assert.equal(cardProperty(".hp-ai-can-do li", "overflow-wrap"), "anywhere", "long labels wrap inside the column");
// CGP-AGENT-D-006: denial body and action remain 14px in both seat layouts at 320px.
{
  const rules = loadRules(real);
  for (const ctx of [shellCtx("base"), ["body", "div.hps-shell"]]) for (const child of ["p", "button"]) {
    assert.equal(compute(rules, [...ctx, "div.hps-denial-notice", ...(child === "p" ? ["div"] : []), child], { w: 320, h: 900, forced: false, reduce: false }).px, 14, "denial notice text floor");
  }
  const button = rules.find(r => r.text === ".hps-denial-notice button");
  assert.equal(button?.decls.find(d => d.prop === "min-height")?.value, "44px", "denial action target floor");
}

}

function mainSweep(real) {
const result = check(real);
if (result.findings.length) {
  console.error(`type-scale: ${result.findings.length} findings`);
  for (const f of result.findings) console.error(`  - ${f}`);
  process.exit(1);
}
assert.ok(result.probes >= 120, `only ${result.probes} probes ran; the inventory is not being read`);
return result;
}

// ─── Negative controls: each mutation must be caught ───────────────────────────────────────────
const controls = (real) => {
const mutate = (file, fn) => ({ ...real, [file]: fn(real[file]) });
const NEGATIVE = [
  ["caption token below the floor", mutate("tokens.css", (s) => s.replace("--hp-font-caption: calc(14px + var(--hp-font-step))", "--hp-font-caption: calc(13px + var(--hp-font-step))")), /hp-font-caption is calc\(13px/],
  ["size tokens declared on :root only (the shell's step cannot reach them)", mutate("tokens.css", (s) => s.replace(/:root, \.hps-shell, \.studio-start \{/, ":root {")), /does not follow the text-size step|not also on \.hps-shell/],
  ["a later personal rule with a literal 12px", mutate("chatDetails.css", (s) => `${s}\n.hps-shell[data-chat-detail="personal"] .hps-tool-log-line { font-size: 12px; }\n`), /hps-tool-log-line.*(without a --hp-font|computes to 12px)/],
  ["a narrow-only rule below the floor (caught at 690px, not at 1280px)", mutate("styles.css", (s) => `${s}\n@media (max-width: 700px) { .tw-workspace .hps-shell[data-chat-detail="personal"] .hps-cit-chip { font-size: 12px; } }\n`), /hps-cit-chip computes to 12px at 690x900/],
  ["a size token that is not defined", mutate("chatDetails.css", (s) => `${s}\n.hps-shell[data-chat-detail="personal"] .hps-cit-chip { font-size: var(--hp-font-small); }\n`), /undefined custom property --hp-font-small/],
  ["an !important base rule outranks the personal override", mutate("styles.css", (s) => s.replace(".hps-edit-note { margin: 0; font-size: 12px;", ".hps-edit-note { margin: 0; font-size: 12px !important;")), /hps-edit-note computes to 12px/],
  ["a shared class left without its personal override", mutate("chatDetails.css", (s) => s.replace(/\n\.hps-shell\[data-chat-detail="personal"\] \.hps-effort,/, "\n")), /hps-effort computes to 12px/],
  ["the composer's tool buttons left at the compact-menu 13px", mutate("chatDetails.css", (s) => s.replace(/\n\.hps-shell\[data-chat-detail="personal"\] \.hps-input button,/, "\n").replace(/\n\.hps-shell\[data-chat-detail="personal"\] \.hps-input:not\(\[data-expanded\]\) \.hps-tools-menu button,/, "\n").replace(/\n\.hps-shell \.hps-input \.hps-tools-menu > button,/, "\n")), /tools-menu button computes to 13px/],
  ["an unclassified new shared rule below 14px", mutate("styles.css", (s) => `${s}\n.hps-new-meta { font-size: 12px; }\n`), /hps-new-meta sets 12px and is not classified/],
  ["the text-size step rule removed", mutate("chatDetails.css", (s) => s.replace('.hps-shell[data-text-size="large"] { --hp-font-step: 2px; }', "")), /data-text-size="large"\] \{ --hp-font-step: 2px \} missing/],
  ["a rail metadata line back at 10px", mutate("taskWorkspace.css", (s) => s.replace(/\.tw-task-meta \{([^}]*)font-size: var\(--hp-font-caption\)/, ".tw-task-meta {$1font-size: 10px")), /tw-task-meta.*(without a --hp-font|computes to 10px)/],
  ["the AI-can-do note left at 12px in personal chat", mutate("chatDetails.css", (s) => s.replace(/\n\.hps-shell\[data-chat-detail="personal"\] \.hp-rail-lesson-note,/, "\n")), /AI-can-do card note .* computes to 12px|hp-rail-lesson-note computes to 12px/],
  ["the run note back to nowrap and rigid", mutate("taskWorkspace.css", (s) => s.replace(/\.tw-run-note \{[^}]*\}/, ".tw-run-note { flex: 0 0 auto; color: var(--tw-muted); font-size: var(--hp-font-caption); white-space: nowrap; }")), /run note .* cannot give way at 390px/],
  ["the trial count allowed to shrink again", mutate("taskWorkspace.css", (s) => s.replace(/\n\s*\.tw-heading \.hps-trial-left \{ flex-shrink: 0; \}/, "")), /trial remaining count can shrink at 390px/],
  ["the task title's full-text title removed", { ...real, "TaskWorkspace.tsx": real["TaskWorkspace.tsx"].replace(/className="tw-title-button" data-hp-tooltip=\{`[^`]*`\}/, 'className="tw-title-button" data-hp-tooltip="작업 이름 바꾸기"') }, /task title button is nowrap with an ellipsis but its markup has no title/],
  ["a stale classification (rule deleted from styles.css)", mutate("styles.css", (s) => s.replace(/\.hps-roll-cancel \{[^}]*\}/, "")), /hps-roll-cancel" no longer sets a font-size/],
  // CGP-DS-R-008 classroom seat (DEC-29b).
  ["a classroom-only class left without its classroom override", mutate("styles.css", (s) => s.replace('.hps-shell:not([data-chat-detail="personal"]) .hp-mission-week,\n', "")), /classroom styles\.css: \.hp-mission-week computes to 12px/],
  ["the classroom shell left at the VS Code 13px", mutate("styles.css", (s) => s.replace('.hps-shell:not([data-chat-detail="personal"]) { font-size: var(--hp-font-caption); }', "")), /classroom bare paragraph \(inherits the shell\) computes to 13px/],
  ["the classroom message body back at 13px", mutate("styles.css", (s) => s.replace('.hps-shell:not([data-chat-detail="personal"]) .hps-msg-body,\n', "")), /classroom message body is 13px/],
  ["a new sub-14px rule in a component file the classroom loads", mutate("lessonTip.css", (s) => `${s}\n.hp-lesson-tip-meta { font-size: 12px; }\n`), /classroom lessonTip\.css: \.hp-lesson-tip-meta computes to 12px/],
  ["the compact-height mission completion line back at 12px", mutate("styles.css", (s) => s.replace(/(> \.hp-mission \.hp-mission-completion \{ order:6;[^}]*?)font-size:var\(--hp-font-caption\)/, "$1font-size:12px")), /mission completion line \(compact-height layout, :has rule\) computes to 12px at \d+x\d+/],
  ["a citation chip number left without its classroom override", mutate("styles.css", (s) => s.replace('.hps-shell:not([data-chat-detail="personal"]) .cp-citation-number,\n', "")), /classroom citationPreview\.css: \.cp-citation-number computes to 11px/],
  ["a stale classroom exemption", mutate("styles.css", (s) => s.replace(/\.hps-instructor-band \{([^}]*)font-size: 12px/, ".hps-instructor-band {$1font-size: 14px")), /CLASSROOM_OUT "\.hps-instructor-band" no longer/],
];
// CGP-DS-D-005 (DES-CGP-DS-09): weights, tracking, leading and the upper scale steps.
const NEGATIVE_TYPE = [
  ["the strong weight token at 700", mutate("tokens.css", (s) => s.replace("--hp-weight-strong: 600", "--hp-weight-strong: 700")), /hp-weight-strong is 700|weight 700/],
  ["the prose leading token at 1.5", mutate("tokens.css", (s) => s.replace("--hp-leading-prose: 1.65", "--hp-leading-prose: 1.5")), /answer paragraph at base: prose line-height 1\.5/],
  ["the title step at 20px", mutate("tokens.css", (s) => s.replace("--hp-font-title: calc(22px", "--hp-font-title: calc(20px")), /hp-font-title is calc\(20px/],
  ["a shared rule that tightens the answer body to 1.5", mutate("styles.css", (s) => `${s}\n.tw-workspace .hps-shell[data-chat-detail="personal"] .hps-msg-body { line-height: 1.5; }\n`), /answer paragraph at base: prose line-height 1\.5/],
  ["prose leading dropped only at 아주 크게", mutate("chatDetails.css", (s) => `${s}\n.hps-shell[data-chat-detail="personal"][data-text-size="xlarge"] .hps-msg-body { line-height: var(--hp-leading-label); }\n`), /answer paragraph at xlarge: prose line-height 1\.5/],
  ["source detail paragraphs at label leading", mutate("taskWorkspace.css", (s) => s.replace(/(\.tw-source-detail p, \.tw-source-empty p \{[^}]*line-height: )var\(--hp-leading-prose\)/, "$1var(--hp-leading-label)")), /source detail paragraph at base: prose line-height 1\.5/],
  ["negative tracking on a shared learner class", mutate("styles.css", (s) => `${s}\n.hps-cit-domain { letter-spacing: -.2px; }\n`), /hps-cit-domain at 1280px: .*letter-spacing -0\.2px/],
  ["answer headings back to -.2px tracking", mutate("chatDetails.css", (s) => s.replace("letter-spacing: var(--hp-tracking-hangul); margin-top", "letter-spacing: -.2px; margin-top")), /answer h1 at 1280px: .*letter-spacing -0\.2px/],
  ["answer strong left at the user agent's bold", mutate("taskWorkspace.css", (s) => s.replace(/\.tw-workspace h1, \.tw-workspace h2,[^{]*\{ font-weight: var\(--hp-weight-strong\); \}/, "")), /answer strong at 1280px: weight 700 \(user agent/],
  ["answer h1 left at 1.15em", mutate("chatDetails.css", (s) => s.replace('.hps-shell[data-chat-detail="personal"] .hps-prose h1 { font-size: var(--hp-font-title); }', "")), /answer h1 at 1280px: size 18\.4px is off/],
  ["a 500 weight in a personal file", mutate("chatDetails.css", (s) => `${s}\n.hps-shell[data-chat-detail="personal"] .hps-tool-log-line { font-weight: 500; }\n`), /hps-tool-log-line \{ font-weight: 500 \} is not a learner-scale token/],
  ["a third weight reached through a token-free shared rule", mutate("styles.css", (s) => `${s}\n.tw-workspace .hps-shell[data-chat-detail="personal"] .hps-tool-log-line { font-weight: 500; }\n`), /hps-tool-log-line at 1280px: weight 500/],
  ["the chips label keeps 0.2px tracking", mutate("chatDetails.css", (s) => s.replace('.hps-shell[data-chat-detail="personal"] .hps-chips-label,\n', "")), /hps-chips-label at 1280px: letter-spacing 0\.2px/],
  ["the naming title left at 17px bold", mutate("chatDetails.css", (s) => s.replace(/\.tw-workspace \.hps-naming-title \{[^}]*\}/, "")), /hps-naming-title at 1280px: size 17px is off/],
  ["the trash dialog heading left at the user agent's bold", mutate("taskWorkspace.css", (s) => s.replace(/\.tw-workspace h1, \.tw-workspace h2,[^{]*\{ font-weight: var\(--hp-weight-strong\); \}/, "")), /tw-trash-dialog h3 at 1280px: weight 700/],
  ["a label leading under 1.5 on a shared class", mutate("styles.css", (s) => `${s}\n.hps-edit-note { line-height: 1.2; }\n`), /hps-edit-note at 1280px: line-height 1\.2 under/],
  ["a 15px shared size the personal shell draws", mutate("styles.css", (s) => `${s}\n.tw-workspace .hps-shell[data-chat-detail="personal"] .hps-edit-note { font-size: 15px; }\n`), /size 15px is off the 14\/16\/18\/22\/28 scale/],
  ["a font shorthand that is not modelled", mutate("chatDetails.css", (s) => `${s}\n.hps-shell[data-chat-detail="personal"] .hps-cit-chip { font: 12px/1 sans-serif; }\n`), /font shorthand not modelled/],
  ["the workspace's default label leading removed", mutate("taskWorkspace.css", (s) => s.replace("\n  line-height: var(--hp-leading-label);\n}\n/* CGP-DS-D-005: two weights.", "\n}\n/* CGP-DS-D-005: two weights.")), /bare <p> in the rail at 1280px: line-height normal/],
  ["bare strong / h3 left at the user agent's bold", mutate("taskWorkspace.css", (s) => s.replace(/\.tw-workspace h1, \.tw-workspace h2,[^{]*\{ font-weight: var\(--hp-weight-strong\); \}/, "")), /bare <strong> in the rail at 1280px: weight 700 \(user agent/],
  ["the write approval dialog without its own leading", mutate("writeApprovalDialog.css", (s) => s.replace(".hps-write-approval { line-height: var(--hp-leading-label); }", "")), /write approval text at 1280px: line-height normal/],
  ["the outbound recipient at the user agent's bold", mutate("outboundDialog.css", (s) => s.replace(".hps-outbound strong { font-weight: var(--hp-weight-strong); }", "")), /outbound recipient \(strong\) at 1280px: weight 700/],
  ["a stale TYPE_SHARED_OUT entry", mutate("styles.css", (s) => s.replace(/(\.hps-roll-probe \{[^}]*?)line-height: [^;]*;/, "$1")), /TYPE_SHARED_OUT "\.hps-roll-probe" no longer/],
];
return { mutate, NEGATIVE, NEGATIVE_TYPE };
};
function runControls(list) {
for (const [what, files, expect, opts] of list) {
  let found;
  try { found = check(files, opts).findings; } catch (e) { found = [String(e.message)]; }
  assert.ok(found.length > 0, `negative control not caught: ${what}`);
  assert.ok(found.some((f) => expect.test(f)), `negative control "${what}" caught for the wrong reason:\n  ${found.slice(0, 4).join("\n  ")}`);
}
}
function runPositives(real) {
const { mutate } = controls(real);
// Positive control: a learner rule that moves up the scale must not be flagged.
assert.deepEqual(check(mutate("chatDetails.css", (s) => `${s}\n.hps-shell[data-chat-detail="personal"] .hps-cit-chip { font-size: var(--hp-font-body); }\n`)).findings, [], "positive control flagged");
// CGP-DS-D-005 positive controls: the other scale steps, the regular weight and prose leading pass.
assert.deepEqual(check(mutate("chatDetails.css", (s) => `${s}\n.hps-shell[data-chat-detail="personal"] .hps-cit-chip { font-size: var(--hp-font-display); font-weight: var(--hp-weight-regular); line-height: var(--hp-leading-prose); letter-spacing: var(--hp-tracking-hangul); }\n`)).findings, [], "D-005 positive control flagged");
assert.deepEqual(check(mutate("styles.css", (s) => `${s}\n.hps-edit-note { font-weight: 600; letter-spacing: 0; line-height: 1.7; }\n`)).findings, [], "D-005 shared positive control flagged");
}
const POSITIVES = ["a learner rule that moves up the scale is not flagged", "the other scale steps, regular weight and prose leading pass", "a shared rule with a 600 weight, tracking 0 and leading 1.7 passes"];

// ─── Cases and smoke units ─────────────────────────────────────────────────────────────────────
// A case is one thing the smoke checks: an element chain at a viewport and text size against a floor
// (or one negative / positive control). The smoke is split into UNIT_COUNT units, each its own
// `*.smoke.mjs` file picked up by the smoke chain (`for f in test/*.smoke.mjs`); every case belongs to
// exactly one unit: 1 = the sweep and positive controls, 2 = the size negative controls, 3 = the type controls.
export const UNIT_COUNT = 3;
const unitOfKind = { negative: 2, "negative-type": 3 };
let casesMemo;
export function listTypeScaleCases() {
  if (casesMemo) return casesMemo;
  const real = loadReal(), trace = [];
  check(real, { trace });
  const { NEGATIVE, NEGATIVE_TYPE } = controls(real);
  const control = (kind, label) => ({ kind, label, chain: "", env: "", size: "", floor: "caught" });
  trace.push(...POSITIVES.map((label) => ({ kind: "positive", label, chain: "", env: "", size: "", floor: "passes" })));
  trace.push(...NEGATIVE.map((n) => control("negative", n[0])), ...NEGATIVE_TYPE.map((n) => control("negative-type", n[0])));
  return (casesMemo = trace.map((c, seq) => ({ seq, unit: unitOfKind[c.kind] ?? 1, ...c })));
}
export const casesOfUnit = (unit) => listTypeScaleCases().filter((c) => c.unit === unit);

export function runUnit(unit) {
  const started = Date.now();
  const real = loadReal();
  let what;
  if (unit === 1) {
    // Report stylesheet regressions as findings before the emulator's known-value
    // assertions can abort (for example, a caption token changed from 14px to 13px).
    const result = mainSweep(real);
    selfChecks(real);
    runPositives(real);
    what = `${result.probes} personal and ${result.classroomProbes} classroom probes ≥${FLOOR}px across ${ENVS.length} viewports, text-size steps followed; DES-CGP-DS-09 scale, weights, tracking and leading on ${result.typeChecked} probes`;
  } else {
    const { NEGATIVE, NEGATIVE_TYPE } = controls(real);
    const list = unit === 2 ? NEGATIVE : NEGATIVE_TYPE.map((n) => [...n, { typeOnly: true }]);
    runControls(list);
    what = `${list.length} negative controls caught`;
  }
  console.log(`type-scale unit ${unit}/${UNIT_COUNT} OK in ${((Date.now() - started) / 1000).toFixed(1)}s: ${what}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runUnit(1);
