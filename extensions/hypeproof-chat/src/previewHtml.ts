// Pure helpers for the preview HTML pipeline. Kept vscode-free so the
// injection / escape logic is unit-testable under plain Node. If a security
// check here is wrong, the .app still launches and renders happily — only a
// failing unit test surfaces the regression.

/**
 * HTML-attribute-escape a string. Encodes the subset that can break out of a
 * double-quoted attribute value: `&`, `"`, `<`, `>`, `'`. Backtick is also
 * encoded because IE used to treat it as an attribute delimiter.
 *
 * NOT a general HTML escape — only safe for use inside `attr="..."`.
 */
export function escapeHtmlAttribute(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/`/g, "&#96;");
}

/**
 * Inject `<base href="${escaped(baseHref)}/">` as the first child of `<head>`
 * inside `html`. If no `<head>` exists (raw fragment), prepends a minimal
 * `<head><base ...></head>`.
 *
 * The trailing slash on baseHref matters — without it, `asset.png` resolves
 * against the *parent* of basePath instead of inside it.
 *
 * `baseHref` MUST already be a webview-loadable URL (e.g., the string form of
 * `webview.asWebviewUri(uri)`); this function does not validate or normalize
 * the URL itself, only escapes it for attribute insertion. Callers that pass
 * arbitrary user-controlled strings here would still get HTML-escape safety
 * (no `"><script>` breakout), but should resolve to a trusted scheme first.
 */
export function injectBaseHref(html: string, baseHref: string): string {
  const withSlash = baseHref.endsWith("/") ? baseHref : `${baseHref}/`;
  const baseTag = `<base href="${escapeHtmlAttribute(withSlash)}">`;
  // Match opening <head ...> tag (any attributes, any case) and inject right
  // after it. Doesn't disturb existing <head> contents.
  const headOpen = /<head\b[^>]*>/i;
  if (headOpen.test(html)) {
    return html.replace(headOpen, (m) => `${m}${baseTag}`);
  }
  // No <head>: try to insert just after <html ...>. Otherwise prepend.
  const htmlOpen = /<html\b[^>]*>/i;
  if (htmlOpen.test(html)) {
    return html.replace(htmlOpen, (m) => `${m}<head>${baseTag}</head>`);
  }
  return `<head>${baseTag}</head>${html}`;
}

/**
 * Build the inner-iframe CSP. AI-generated games rely on inline `<script>`
 * blocks and (occasionally) `eval`-style patterns (canvas loops, function
 * constructors), so we MUST grant `'unsafe-inline' 'unsafe-eval'` here —
 * without them the game's click/keyboard handlers never bind and the preview
 * looks rendered but inert.
 *
 * The exfil gate is `connect-src`/`frame-src`/`img-src`/etc. excluding
 * `https:` so generated code can't reach attacker.com via fetch, WebSocket,
 * remote frame, or 1×1 image beacon. Workspace assets are reachable via the
 * webview's own `cspSource` (vscode-webview://...).
 *
 * Why this is necessary: with `allow-same-origin` on the iframe sandbox,
 * `about:srcdoc` documents inherit the parent shell's CSP (CSP3 §4.2.2).
 * The shell's `script-src 'nonce-XXX'` would otherwise block every inline
 * script in the generated game.
 */
export function buildInnerCsp(cspSource: string): string {
  return [
    `default-src 'self' ${cspSource} data: blob:`,
    `script-src 'self' ${cspSource} 'unsafe-inline' 'unsafe-eval'`,
    `style-src 'self' ${cspSource} 'unsafe-inline'`,
    `img-src 'self' ${cspSource} data: blob:`,
    `media-src 'self' ${cspSource} data: blob:`,
    `font-src 'self' ${cspSource} data:`,
    `connect-src 'self' ${cspSource}`,
    `frame-src 'none'`,
    `object-src 'none'`,
    // base-uri must allow cspSource so the injected `<base href="${webview
    // URI}">` isn't blocked. 'self' alone matches only about:srcdoc, not
    // the webview-resource URL.
    `base-uri ${cspSource}`,
  ].join("; ");
}

/**
 * Inject `<meta http-equiv="Content-Security-Policy" content="...">` as the
 * first child of `<head>` so it takes effect before any inline script in the
 * inner page runs. Same insertion strategy as `injectBaseHref`.
 *
 * Call AFTER `injectBaseHref` so the meta tag ends up *before* `<base>` in
 * source order — both prepend right after `<head>`, so the last call wins
 * the leftmost slot. The CSP meta should be the very first child per spec
 * recommendation.
 */
export function injectInnerCsp(html: string, cspSource: string): string {
  const csp = buildInnerCsp(cspSource);
  const metaTag = `<meta http-equiv="Content-Security-Policy" content="${escapeHtmlAttribute(csp)}">`;
  const headOpen = /<head\b[^>]*>/i;
  if (headOpen.test(html)) {
    return html.replace(headOpen, (m) => `${m}${metaTag}`);
  }
  const htmlOpen = /<html\b[^>]*>/i;
  if (htmlOpen.test(html)) {
    return html.replace(htmlOpen, (m) => `${m}<head>${metaTag}</head>`);
  }
  return `<head>${metaTag}</head>${html}`;
}

/**
 * CGP-SHELL-R-026 — the preview's link relay. A generated page cannot leave the sandbox (no popups, no top navigation,
 * no https frames), so a click on an external link inside it is relayed to the host, which shows the confirm dialog.
 * The relay acts only on a trusted click (`isTrusted`) on an `<a href>` with an absolute http(s) address that is not
 * the page itself. This is defence in depth only: a page script can post the same message shape to its parent, so the
 * host is the boundary (every preview link asks, rate-limited to one per 2 s, for every seat).
 */
export const PREVIEW_LINK_MESSAGE = "hp:open-link";
export const PREVIEW_LINK_RELAY = `(function(){document.addEventListener("click",function(e){if(!e.isTrusted||e.defaultPrevented||e.button!==0)return;var t=e.target;var a=t&&t.closest?t.closest("a[href]"):null;if(!a)return;var h=a.href;if(!/^https?:\\/\\//i.test(h))return;e.preventDefault();try{parent.postMessage({type:"${PREVIEW_LINK_MESSAGE}",href:h},"*")}catch(_){}},true)})();`;
export function injectLinkRelay(html: string): string {
  return injectFirst(html, `<script>${PREVIEW_LINK_RELAY}</script>`);
}
/** Put `tag` first in the document's head, on the same line, so the page's own line numbers stay. */
export function injectFirst(html: string, tag: string): string {
  const headOpen = /<head\b[^>]*>/i;
  if (headOpen.test(html)) return html.replace(headOpen, (m) => `${m}${tag}`);
  const htmlOpen = /<html\b[^>]*>/i;
  if (htmlOpen.test(html)) return html.replace(htmlOpen, (m) => `${m}<head>${tag}</head>`);
  return `<head>${tag}</head>${html}`;
}

/** A stand-in's script without a line break: the page's own line numbers stay (REQ-STUDIO-PAGE-ERROR names one to the coach). */
const oneLine = (script: string): string => `<script>${script.replace(/\n/g, " ")}</script>`;

/** What one page keeps in `localStorage`, by key. */
export type PageEntries = Record<string, string>;
export const PAGE_STORAGE_MESSAGE = "hp:page-storage";
/** More than this is not kept for the next drawing; the page itself goes on working. */
export const PAGE_ENTRIES_MAX_CHARS = 500_000;
/** What a page reported, or null when it is no plain list of texts or too large. The page is untrusted. */
export function pageEntries(value: unknown): PageEntries | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const list = Object.entries(value);
  let size = 0;
  for (const [k, v] of list) if (typeof v !== "string" || (size += k.length + v.length) > PAGE_ENTRIES_MAX_CHARS) return null;
  return Object.fromEntries(list);
}

/**
 * REQ-STUDIO-PREVIEW-STORAGE: the preview's sandbox has no origin, so reading `localStorage` or `sessionStorage` throws and
 * the page's script ends there: a page that looks whole and answers no press. The coach may use them (a browser and the live
 * preview allow it), so the page gets a stand-in here. Nothing of Studio becomes reachable. Where the real one works it is
 * left alone. `kept` is what the same page had in `localStorage` when it was last drawn; the page reports each change to its
 * parent, and the host holds it in memory only.
 */
export function pageStorageScript(kept: PageEntries = {}): string {
  return `(function(){var kept=${JSON.stringify(Object.entries(kept)).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")};["localStorage","sessionStorage"].forEach(function(n){try{void window[n];return}catch(_){}
var local=n==="localStorage",d=new Map(local?kept:[]),waiting=false,changed=function(){if(!local||waiting)return;waiting=true;setTimeout(function(){waiting=false;parent.postMessage({type:"${PAGE_STORAGE_MESSAGE}",entries:Object.fromEntries(d)},"*")},0)};
var put=function(k,v){d.set(String(k),String(v));changed()},drop=function(k){if(d.delete(String(k)))changed()};
var api={getItem:function(k){k=String(k);return d.has(k)?d.get(k):null},setItem:put,removeItem:drop,clear:function(){d.clear();changed()},key:function(i){var k=Array.from(d.keys());return i<k.length?k[i]:null}};
var s=new Proxy({},{get:function(_,k){return k==="length"?d.size:api[k]||(typeof k==="string"?d.get(k):undefined)},set:function(_,k,v){put(k,v);return true},deleteProperty:function(_,k){drop(k);return true},has:function(_,k){return k==="length"||k in api||d.has(k)},ownKeys:function(){return Array.from(d.keys())},getOwnPropertyDescriptor:function(_,k){return d.has(k)?{value:d.get(k),writable:true,enumerable:true,configurable:true}:undefined}});
try{Object.defineProperty(window,n,{value:s,configurable:true})}catch(_){}})})();`;
}
export function injectPageStorage(html: string, kept?: PageEntries): string {
  return injectFirst(html, oneLine(pageStorageScript(kept)));
}

/**
 * REQ-1328..1331: the preview's sandbox has no modals, so `alert()` shows nothing and `confirm()`/`prompt()` answer "no" in
 * silence. The page gets stand-ins that write the text into the page itself; `confirm()` returns false and `prompt()` null,
 * with a notice that this view cannot be answered. The box sits in the page's normal flow (never fixed), so it covers nothing. Where the page has no body yet (a script in the head), the lines wait for it.
 */
export const PREVIEW_DIALOG_NOTICE = "이 보기에서는 페이지 안에서 답할 수 없어요. 그래서 '아니요'(취소)로 처리했어요.";
export const PREVIEW_DIALOGS = `(function(){var q=[],N=${JSON.stringify(PREVIEW_DIALOG_NOTICE)};var flush=function(){var b=document.body;if(!b||!q.length)return;var d=document.getElementById("hp-dialog-box");if(!d){d=document.createElement("div");d.id="hp-dialog-box";d.setAttribute("style","position:static;margin:8px;background:#fffbe6;color:#222;border:1px solid #d4b106;border-radius:8px;padding:8px 12px;font:14px sans-serif;white-space:pre-wrap");b.appendChild(d)}while(q.length){var it=q.shift(),p=document.createElement("div");p.textContent=it[0];d.appendChild(p);if(it[1]){var n=document.createElement("div");n.textContent=it[1];n.style.opacity="0.7";d.appendChild(n)}}};var add=function(t,n){q.push([String(t===undefined?"":t),n]);try{flush()}catch(_){}};document.addEventListener("DOMContentLoaded",function(){try{flush()}catch(_){}});var def=function(k,f){try{Object.defineProperty(window,k,{value:f,configurable:true,writable:true})}catch(_){}};def("alert",function(t){add(t)});def("confirm",function(t){add(t,N);return false});def("prompt",function(t){add(t,N);return null})})();`;
export function injectPageDialogs(html: string): string {
  return injectFirst(html, oneLine(PREVIEW_DIALOGS));
}

/**
 * REQ-STUDIO-PREVIEW-FORMS: the preview's sandbox forbids forms (REQ-D3), and a browser then drops a submit before the page
 * hears of it: `form.addEventListener("submit", …)`, the usual way to write "press the button or Enter", never runs. This
 * tells the page's own handlers, in the order a browser does (validity first, then a cancelable submit event). Nothing is
 * ever sent: the sandbox still refuses the submission itself, whatever the page's handler does.
 */
export const PREVIEW_FORM_SUBMIT = `(function(){
var isSubmit=function(e){return e.type==="submit"||e.type==="image"};
var send=function(f,b){if(!f.isConnected)return;if(!f.noValidate&&!(b&&b.formNoValidate)&&!f.reportValidity())return;
if(!f.dispatchEvent(new SubmitEvent("submit",{bubbles:true,cancelable:true,submitter:b||null})))return;
if(((b&&b.getAttribute("formmethod"))||f.getAttribute("method")||"").toLowerCase()==="dialog"){var d=f.closest("dialog[open]");if(d)d.close(b&&b.value||undefined)}};
var later=function(e,run){setTimeout(function(){if(!e.defaultPrevented)run()},0)};
window.addEventListener("click",function(e){var b=e.target&&e.target.closest?e.target.closest("button,input"):null;if(!b||!b.form||b.disabled||!isSubmit(b))return;var f=b.form;later(e,function(){send(f,b)})},true);
window.addEventListener("keydown",function(e){var i=e.target;if(e.key!=="Enter"||e.isComposing||e.keyCode===229||!i||i.tagName!=="INPUT"||!i.form)return;
var f=i.form,all=Array.from(f.elements),line=function(x){return x.tagName==="INPUT"&&!/^(hidden|checkbox|radio|range|color|file|submit|image|reset|button)$/.test(x.type)};
if(!line(i)||all.some(isSubmit)||f.querySelector('input[type="image"]')||all.filter(line).length!==1)return;later(e,function(){send(f,null)})},true);
HTMLFormElement.prototype.requestSubmit=function(b){send(this,b||null)};
})();`;
export function injectFormSubmit(html: string): string {
  return injectFirst(html, oneLine(PREVIEW_FORM_SUBMIT));
}
