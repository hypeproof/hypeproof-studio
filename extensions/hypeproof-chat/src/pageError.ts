// REQ-STUDIO-PAGE-ERROR — the learner opened their page and it threw an error: one calm line, and one button that puts a
// ready sentence into the message field. Pure: no vscode, no DOM. Used by the live preview server, the sandboxed
// preview, the chat host and the chat view.
//
// Everything a report holds was written by a page, and a page can forge one. So the host shortens it, never runs it and
// never treats it as an instruction: it is only ever shown inside a sentence the learner reads and sends themselves.

import type { PageAsk } from "./pageAsk";

/** Where the live server's pages post a report (`{t: token, load, name, message, file, line}`). */
export const PAGE_ERROR_PATH = "/__hp_page_error";
export const PAGE_ERROR_MESSAGE = "hp:page-error";
export const PAGE_ERROR_MAX_BYTES = 2048;
const TEXT_MAX = 120;

export type PageErrorSurface = "live" | "sandbox";
export interface PageError {
  /** `live:3` / `sandbox:7`: the one page load this belongs to. */
  load: string;
  /** A built-in error name, or `other`. The only thing about the error that is ever recorded. */
  name: string;
  /** Shortened page text; may be empty. */
  text: string;
  /** File name when the error is not in the page itself; null otherwise. */
  file: string | null;
  line: number | null;
}

const NAMES = ["Error", "TypeError", "ReferenceError", "SyntaxError", "RangeError"];

/** Page text made harmless to quote: one line, no addresses, paths, quotes, brackets or code marks, at most 120 characters. */
export function cleanPageText(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const text = raw.slice(0, 2000)
    .replace(/[a-z][\w+.-]*:\/\/\S+/gi, " ")
    .replace(/(?:[a-z]:)?(?:[\\/][^\s\\/]+){2,}/gi, " ")
    .replace(/[\p{C}\p{Z}\s]+/gu, " ")
    .replace(/[`"“”„«»<>[\]{}]/g, "")
    .replace(/ {2,}/g, " ").trim();
  const chars = [...text];
  return chars.length > TEXT_MAX ? `${chars.slice(0, TEXT_MAX - 1).join("")}…` : text;
}

/** A report from a page, or null when it is not one. `load` is the number Studio gave that page load. */
export function readPageError(raw: unknown, surface: PageErrorSurface): PageError | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!Number.isSafeInteger(r.load)) return null;
  const file = typeof r.file === "string" ? r.file.split(/[?#]/)[0].split(/[\\/]/).pop() ?? "" : "";
  return {
    load: `${surface}:${r.load}`,
    name: typeof r.name === "string" && NAMES.includes(r.name) ? r.name : "other",
    text: cleanPageText(r.message),
    file: /^[\p{L}\p{N}_.-]{1,60}$/u.test(file) ? file : null,
    line: Number.isSafeInteger(r.line) && (r.line as number) > 0 && (r.line as number) < 1_000_000 ? (r.line as number) : null,
  };
}

/** The sentence the button writes. The page's own words stay in quotation marks, named as something for the coach: the learner need not understand them. */
export function pageErrorSentence(error: Pick<PageError, "text" | "file" | "line">): string {
  const where = [error.file, error.line === null ? null : `${error.line}번째 줄`].filter(Boolean).join(" ");
  const facts = [error.text && `“${error.text}”`, where].filter(Boolean).join(", ");
  return `내 페이지를 열었는데 멈춘 곳이 있어요. 고쳐 주세요.${facts ? ` (코치가 볼 내용: ${facts})` : ""}`;
}

/** The line, the button and that sentence. One page load asks once: its number is the id. */
export function pageErrorAsk(error: PageError): PageAsk {
  return { id: error.load, line: "이 페이지에서 멈춘 곳이 있어요", action: "고쳐 달라고 쓰기", sentence: pageErrorSentence(error) };
}

/**
 * The page half: one line of script, first in the document. It sends the first thrown error of this page load, once,
 * and changes nothing in the page. Not sent: a missing picture or file (no ErrorEvent), the browser's harmless
 * "ResizeObserver loop" note, and a refused promise that is not a programming error (a sound that may not start by itself).
 * `skip` is the number of lines Studio put above the page's own first line break.
 */
function reporter(send: string, config: Record<string, unknown>): string {
  const code = `(function(c){try{var W=window,D=document,L=W.location,P=W.Promise,S=W.JSON.stringify,F=W.fetch,O=W.parent,E=W.ErrorEvent,N=${JSON.stringify(NAMES)},done=false;`
    + `var me=D.currentScript;if(me)me.remove();var here=String(L.href).split("#")[0];${send}`
    + `var str=function(v){try{return String(v).slice(0,300)}catch(e){return""}};`
    + `var report=function(name,message,file,line){if(done)return;done=true;try{var own=!file||file===here;send({load:c.load,name:str(name),message:str(message),file:own?"":str(file),line:own&&line?line-c.skip:line})}catch(e){}};`
    + `W.addEventListener("error",function(ev){if(!(ev instanceof E))return;var m=str(ev.message),e=ev.error;if(/ResizeObserver loop/.test(m))return;var known=e&&typeof e==="object"&&"message" in e;report(known?e.name:"",known?e.message:m,ev.filename,ev.lineno)});`
    + `W.addEventListener("unhandledrejection",function(ev){var e=ev.reason;if(!e||typeof e!=="object"||N.indexOf(e.name)<0)return;report(e.name,e.message,"",0)});`
    + `}catch(e){}})(${JSON.stringify(config)})`;
  return `<script>${code.replace(/<\/|<!--/g, m => `\\u003c${m.slice(1)}`)}</script>`;
}

/** For a page of the live server. `skip`: line breaks in what else Studio puts in front of the page. */
export function livePageErrorSnippet(load: number, token: string, skip: number): string {
  return reporter(`var url=new W.URL(c.path,here).href;var send=function(r){r.t=c.token;F.call(W,url,{method:"POST",body:S(r),keepalive:true,cache:"no-store"}).catch(function(){})};`,
    { load, token, skip, path: PAGE_ERROR_PATH });
}

/** For the sandboxed preview: the shell passes the message to the host. */
export function sandboxPageErrorSnippet(load: number): string {
  return reporter(`var send=function(r){r.type=c.type;O.postMessage(r,"*")};`, { load, skip: 0, type: PAGE_ERROR_MESSAGE });
}
