/** What in a coach's answer can be shown as a page. Shared by the host and the chat view, so both build the same bytes. */

const WRAPPER_HEAD = `<!doctype html>
<html><head><meta charset="utf-8"><style>body{margin:0;font-family:sans-serif;padding:12px}</style></head>
<body><script>
try { `;

/** A page around a script that came without one. */
export function wrapScript(js: string): string {
  return `${WRAPPER_HEAD}${js} } catch (err) { document.body.innerHTML = '<pre style="color:#c00">'+ err +'</pre>'; }
</script></body></html>`;
}

/** This "page" is only a script that Studio wrapped itself: it may be a piece of a larger page. */
export function isWrappedScript(html: string): boolean {
  return html.startsWith(WRAPPER_HEAD);
}

/**
 * Pull renderable HTML out of an assistant message. Order of preference:
 *   1. ```html fenced block that is a full document (has <html> or <body>)
 *   2. Full <!doctype html...> document anywhere in the text
 *   3. ```javascript or ```js block → wrap into a minimal HTML shell, unless `wrapJs` is false
 *      (a streaming probe: the reply is not finished) or the reply holds an html fragment
 * A fragment (an example in an explanation) is not a page, and a js block beside one is part of the
 * same example, whatever their order in the reply.
 * Returns null if nothing renderable found. A wrapped script never replaces a saved page (REQ-STUDIO-PIECE-KEEPS-PAGE).
 */
export function extractRenderableHtml(text: string, opts?: { wrapJs?: boolean }): string | null {
  const fullDocument = /<html[\s>]|<body[\s>]/i;
  const fence = /```(?:html|HTML)\s*\n([\s\S]*?)\n```/g;
  let hasFragment = false;
  for (let m = fence.exec(text); m; m = fence.exec(text)) {
    if (fullDocument.test(m[1])) return m[1].trim();
    hasFragment = true;
  }

  const doctype = /<!doctype\s+html[\s\S]*?<\/html\s*>/i.exec(text);
  if (doctype) return doctype[0];

  if (hasFragment || opts?.wrapJs === false) return null;

  const jsFence = /```(?:javascript|js)\s*\n([\s\S]*?)\n```/.exec(text);
  return jsFence ? wrapScript(jsFence[1].trim()) : null;
}

/** REQ-STUDIO-PIECE-KEEPS-PAGE — what the learner reads, and what the coach is asked once in the same turn. */
export const PIECE_KEPT_LINE = "방금 답은 코드 조각이라 지금 페이지는 그대로 두고, 바뀐 페이지 전체를 다시 부탁했어요.";
export const PIECE_NOT_MADE_LINE = "바뀐 페이지를 받지 못했어요. 지금 페이지는 그대로예요.";
export const PIECE_RUN_NOTICE = "이 코드는 페이지의 한 조각이라 지금 페이지는 그대로 두었어요. 바뀐 페이지 전체를 만들어 달라고 해 보세요.";
export const WHOLE_PAGE_REQUEST = "[Studio 안내: 이 줄은 학습자가 쓴 말이 아니다. 방금 답에는 코드 조각만 있어서 저장된 index.html은 그대로다. "
  + "그 코드로 페이지를 바꾸려던 것이면 지금 페이지의 내용을 모두 살린 바뀐 index.html 전체를 한 번에 만들어라. 파일 도구가 있으면 파일을 직접 고쳐라. "
  + "설명을 위한 예시였거나 지금 페이지의 내용을 알 수 없으면 페이지를 만들지 말고 짧은 한 문장으로 답해라.]";
