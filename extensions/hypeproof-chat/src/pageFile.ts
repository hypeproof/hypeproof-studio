// REQ-STUDIO-PAGE-FILE — "내가 만든 화면 파일로 저장": the learner's page as ONE html file that opens on any computer
// without Studio. Pure: no vscode, no disk, no DOM; the caller says how a file of the work folder is read.
//
// Every local script, stylesheet, picture, sound and data file the page loads goes into the page as a data: address, in
// the place where its name stood. So `defer`, `media`, the order of scripts and a comparison of two names keep their
// meaning. What cannot go in is reported, never dropped without a word: after the replacement, a file of the folder whose
// name still stands in the page (a second page, a module's import, a worker, a frame), or whose name the page puts
// together from pieces ('img/' + n + '.png'), is `leftOut`.

import * as path from "node:path";
import { extractTitle } from "./galleryPublish.ts";

export interface PageFolder {
  /** The bytes of one regular file of the work folder ("/"-relative), or null: not there, a link, hidden, too large. */
  read(rel: string): Buffer | null;
  /** The regular files of the folder, without hidden folders and node_modules. */
  files(): readonly string[];
}
export interface SinglePage {
  html: string;
  /** What the file is made of, as it was read: the page first, then each file that went in. For the search for keys. */
  sources: Buffer[];
  /** What stays behind; `code` = without it the page may do nothing at all. */
  leftOut: { name: string; code: boolean }[];
  /** The page loads something from the internet itself. */
  online: boolean;
  /** The page writes into the browser's storage (a score, a list): what it kept in Studio is not in the file. */
  keeps: boolean;
}

const MIME: Record<string, string> = {
  js: "text/javascript", mjs: "text/javascript", css: "text/css", json: "application/json", csv: "text/csv", txt: "text/plain", vtt: "text/vtt",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml", bmp: "image/bmp", ico: "image/x-icon",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac", mp4: "video/mp4", webm: "video/webm",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
};
/** Known to a page but never put in: another page, a program that has to be loaded by its address. */
const OUTSIDE_ONLY = ["html", "htm", "wasm"];
const SCRIPTS = ["js", "mjs", "wasm"];
/** Without one of these a page may do nothing at all. */
const CODE = [...SCRIPTS, "json"];
const TEXT = ["js", "mjs", "css", "json", "csv", "txt", "vtt"];
/** Do these scripts write into the browser's storage? Read from the text, without running it: a name that is only mentioned, only
 *  read, or stands in a comment does not count. In doubt no, a miss is better than a sentence that is not true. */
function writesStorage(scripts: readonly string[]): boolean {
  const text = scripts.join("\n").replace(/^\s*\/\/.*$/gm, "").replace(/(^|\s)\/\*[\s\S]*?\*\//g, "$1");
  return /\bindexedDB\s*\.\s*open\s*\(/.test(text)
    || (/\b(?:local|session)Storage\b/.test(text) && /\.\s*setItem\s*\(/.test(text))
    || /\b(?:local|session)Storage\s*(?:\.\s*[\w$]+|\[[^\]\n]+\])\s*=(?!=)/.test(text);
}
/** All files together. A video of this size already makes a file nobody can open quickly. */
export const PAGE_FILE_MAX_BYTES = 40 * 1024 * 1024;

const extOf = (name: string) => /\.([A-Za-z0-9]{2,5})$/.exec(name)?.[1].toLowerCase() ?? "";
const REMOTE = /^\s*(?:https?:)?\/\//i;

/** The folder file an address in the page means, read from the folder `dir`; null for a full address or one that leads outside. */
function localPath(address: string, dir: string): string | null {
  const raw = address.trim();
  if (!raw || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(raw)) return null;
  let name = raw.split(/[?#]/)[0];
  try { name = decodeURIComponent(name); } catch { /* a stray % is part of the name */ }
  const rel = path.posix.normalize(name.startsWith("/") ? name.slice(1) : path.posix.join(dir, name));
  return !name || rel === "." || rel.startsWith("..") ? null : rel;
}

interface Tag { name: string; attrs: { name: string; value: string; quote: string; start: number; end: number }[]; start: number; end: number; body?: [number, number] }
const RAW_TEXT = ["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes"];
/** The start tags of a page, outside comments, with the place of each value. Text inside a script or style is its `body`. */
function* tags(html: string): Generator<Tag> {
  const open = /<([a-zA-Z][^\s/>]*)/y, attr = /[\s/]*([^\s/>][^\s/>=]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>][^\s>]*))?/y, close = /[\s/]*>/y;
  for (let i = html.indexOf("<"); i >= 0; i = html.indexOf("<", i)) {
    if (html.startsWith("<!--", i)) { const e = html.indexOf("-->", i + 2); if (e < 0) return; i = e + 3; continue; }
    open.lastIndex = i;
    const m = open.exec(html);
    if (!m) { i++; continue; }
    const tag: Tag = { name: m[1].toLowerCase(), attrs: [], start: i, end: 0 };
    for (i = open.lastIndex; ;) {
      attr.lastIndex = i;
      const a = attr.exec(html);
      if (!a) break;
      i = attr.lastIndex;
      const written = a[2] ?? "", quote = /^["']/.exec(written)?.[0] ?? "";
      tag.attrs.push({ name: a[1].toLowerCase(), value: quote ? written.slice(1, -1) : written, quote: quote || '"', start: i - written.length, end: i });
    }
    close.lastIndex = i;
    if (!close.exec(html)) return;
    tag.end = i = close.lastIndex;
    if (RAW_TEXT.includes(tag.name)) {
      const end = new RegExp(`</${tag.name}(?=[\\s/>])`, "gi");
      end.lastIndex = i;
      const e = end.exec(html)?.index ?? html.length;
      tag.body = [i, e]; i = e;
    }
    yield tag;
  }
}

/** Which attributes load a file by its address. Everything else that names a file is left as it is and reported. */
const LOADS: Record<string, readonly string[]> = {
  script: ["src"], img: ["src"], source: ["src"], audio: ["src"], video: ["src", "poster"], track: ["src"], input: ["src"], image: ["href", "xlink:href"], link: ["href"],
};

export function singlePage(page: { rel: string; html: string }, folder: PageFolder, limit = PAGE_FILE_MAX_BYTES): SinglePage {
  const html = page.html.replace(/^\uFEFF/, ""), sources: Buffer[] = [Buffer.from(html, "utf8")];
  const packed = new Map<string, string | null>(), texts: string[] = [], scripts: string[] = [];
  let left = limit, online = false;

  /** The file as a data: address, or null when it has to stay outside. A file is put in once and then repeated. */
  const pack = (rel: string): string | null => {
    const known = packed.get(rel);
    if (known !== undefined) return known;
    packed.set(rel, null); // a stylesheet that imports itself ends here
    const ext = extOf(rel), bytes = MIME[ext] && rel !== page.rel ? folder.read(rel) : null;
    if (!bytes || bytes.length > left) return null;
    left -= bytes.length;
    let out: Uint8Array = bytes;
    if (ext === "css") out = Buffer.from(css(bytes.toString("utf8"), path.posix.dirname(rel)), "utf8");
    else if (ext === "js" || ext === "mjs") out = Buffer.from(js(bytes.toString("utf8")), "utf8");
    if (out !== bytes) texts.push(Buffer.from(out).toString("utf8"));
    sources.push(bytes);
    const url = `data:${MIME[ext]}${TEXT.includes(ext) ? ";charset=utf-8" : ""};base64,${Buffer.from(out).toString("base64")}`;
    packed.set(rel, url);
    return url;
  };
  const load = (address: string, dir: string): string | null => {
    if (REMOTE.test(address)) online = true;
    const rel = localPath(address.replace(/&amp;/g, "&"), dir), url = rel && pack(rel);
    return url ? url + (/#[^#]*$/.exec(address.trim())?.[0] ?? "") : null;
  };
  // A stylesheet's addresses are read from its own folder; a script's from the folder of the page.
  const css = (text: string, dir: string) => text
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)/gi, (all, a, b, c) => { const url = load(a ?? b ?? c, dir); return url ? `url(${url})` : all; })
    .replace(/(@import\s+)(?:"([^"]*)"|'([^']*)')/gi, (all, at, a, b) => { const url = load(a ?? b, dir); return url ? `${at}url(${url})` : all; });
  const pageDir = path.posix.dirname(page.rel);
  // A text in a script that is exactly the name of a file of the folder. Scripts and other pages keep their name (reported below).
  const js = (text: string) => {
    scripts.push(text);
    if (/\b(?:fetch|import|importScripts|Worker|Audio|WebSocket|EventSource|open)\s*\(\s*["'`](?:https?:|wss?:)?\/\/|\bfrom\s*["'](?:https?:)?\/\/|\.src\s*=\s*["'`](?:https?:)?\/\/|["'`]https?:\/\/[^"'`\s]+\.(?:m?js|css|png|jpe?g|gif|webp|svg|mp3|wav|ogg|json)["'`]/i.test(text)) online = true;
    return text.replace(/(["'`])((?:\.{0,2}\/)?[^"'`\\\n$<>{}]{1,200}\.[A-Za-z0-9]{2,5})((?:[?#][^"'`\\\n]{0,200})?)\1/g, (all, q, name) => {
      const rel = SCRIPTS.includes(extOf(name)) ? null : localPath(name, pageDir), url = rel && pack(rel);
      return url ? q + url + q : all;
    });
  };

  const edits: [number, number, string][] = [];
  let policy = false;
  for (const tag of tags(html)) {
    const get = (name: string) => tag.attrs.find((a) => a.name === name)?.value ?? "";
    const rel = get("rel").toLowerCase();
    // Only hints to the browser; at home they would point to nothing.
    if (tag.name === "link" && /\b(?:manifest|preload|prefetch|modulepreload)\b/.test(rel) && !REMOTE.test(get("href"))) { edits.push([tag.start, tag.end, ""]); continue; }
    if (tag.name === "meta" && get("http-equiv").toLowerCase() === "content-security-policy") policy = true;
    if (["iframe", "embed", "object"].includes(tag.name) && (REMOTE.test(get("src")) || REMOTE.test(get("data")))) online = true;
    let swapped = false;
    for (const a of tag.attrs) {
      let next: string | null = null;
      if (a.name === "srcset" && (tag.name === "img" || tag.name === "source")) {
        next = a.value.split(/,(?=\s)|,$/).map((one) => { const [, address, size] = /^\s*(\S*)(.*)$/s.exec(one)!; return (load(address, pageDir) ?? address) + size; }).join(", ");
      } else if (LOADS[tag.name]?.includes(a.name) && (tag.name !== "link" || /\b(?:stylesheet|icon)\b/.test(rel))) swapped = !!(next = load(a.value, pageDir)) || swapped;
      else if (a.name === "style") next = css(a.value, pageDir);
      else if (/^on[a-z]/.test(a.name)) next = js(a.value);
      // A data: address holds no quotation mark and no &, so the value goes back in the marks it had.
      if (next !== null && next !== a.value) edits.push([a.start, a.end, a.quote + next + a.quote]);
    }
    // The check sum was made for the file as it lay in the folder.
    const sum = swapped ? tag.attrs.find((a) => a.name === "integrity") : undefined;
    if (sum) edits.push([sum.start, sum.end, '""']);
    if (tag.body && (tag.name === "script" || tag.name === "style")) {
      const body = html.slice(...tag.body), next = tag.name === "script" ? js(body) : css(body, pageDir);
      if (next !== body) edits.push([...tag.body, next]);
    }
  }
  let out = "", at = 0;
  edits.sort((a, b) => a[0] - b[0]);
  for (const [start, end, text] of edits) { out += html.slice(at, start) + text; at = end; }
  out += html.slice(at);

  // What still stands in the page by its name, or is put together from pieces.
  const rest = [out, ...texts].join("\n").replace(/;base64,[A-Za-z0-9+/=]+/g, "");
  const inside = new Set([...packed].filter(([, url]) => url).map(([rel]) => path.posix.basename(rel)));
  const ends = [...rest.matchAll(/(?:\}|\+\s*["'`]|["'`](?=\.))([^"'`\\\n${}]{0,80}\.[A-Za-z0-9]{2,5})(?:[?#][^"'`\\\n]{0,80})?["'`]/g)].map((m) => m[1]);
  const named = (name: string) => [name, encodeURIComponent(name), encodeURI(name)].some((n) => {
    for (let i = rest.indexOf(n); i >= 0; i = rest.indexOf(n, i + 1)) if (!/[\p{L}\p{N}_-]/u.test(rest[i - 1] ?? " ") && !/[\p{L}\p{N}_-]/u.test(rest[i + n.length] ?? " ")) return true;
    return false;
  });
  const leftOut: SinglePage["leftOut"] = [];
  for (const rel of folder.files()) {
    const name = path.posix.basename(rel), ext = extOf(name);
    if (rel === page.rel || packed.get(rel) || !(MIME[ext] || OUTSIDE_ONLY.includes(ext))) continue;
    if ((!inside.has(name) && named(name)) || ends.some((end) => rel.endsWith(end))) leftOut.push({ name, code: CODE.includes(ext) });
  }
  // A page with its own list of allowed sources refuses what was put in.
  if (policy && inside.size && !leftOut.some((f) => f.code)) leftOut.unshift({ name: [...inside][0], code: true });
  // The mark in front says UTF-8 also when the page itself does not, or says it too far down.
  return { html: "\uFEFF" + out, sources, leftOut, online, keeps: writesStorage(scripts) };
}

export const PAGE_FILE_FALLBACK = "내가 만든 화면";
/** A file name for Windows and macOS from the page's title. `avoid`: what may never be in it (the seat's code, the learner's name). */
export function pageFileName(html: string, avoid: readonly string[] = []): string {
  const entity: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };
  const clean = (s: string) => s.replace(/^[\s.]+|[\s.]+$/g, "");
  const title = extractTitle(html, "").replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e) => entity[e]).normalize("NFC")
    .replace(/\p{Cf}/gu, "").replace(/[\p{C}\p{Zl}\p{Zp}\\/:*?"<>|]/gu, " ").replace(/\s+/g, " ");
  const name = clean([...clean(title)].slice(0, 40).join(""));
  const refused = !name || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name) || avoid.some((a) => a.trim().length >= 2 && name.toLowerCase().includes(a.trim().toLowerCase()));
  return `${refused ? PAGE_FILE_FALLBACK : name}.html`;
}

/** "이름.html", "이름 2.html", … */
export function numbered(name: string, n: number): string {
  const ext = path.extname(name);
  return n < 2 ? name : `${name.slice(0, name.length - ext.length)} ${n}${ext}`;
}
