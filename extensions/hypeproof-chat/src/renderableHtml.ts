/** What in a coach's answer can be shown as a page. Shared by the host and the chat view, so both read it the same way. */

const WRAPPER_HEAD = `<!doctype html>
<html><head><meta charset="utf-8"><style>body{margin:0;font-family:sans-serif;padding:12px}</style></head>
<body><script>
try { `;

/** A page around a script that came without one. */
function wrapScript(js: string): string {
  return `${WRAPPER_HEAD}${js} } catch (err) { document.body.innerHTML = '<pre style="color:#c00">'+ err +'</pre>'; }
</script></body></html>`;
}

/** Has its own document markup, not only inside a script or a comment. */
function isDocument(html: string): boolean {
  const markup = html.replace(/<!--[\s\S]*?(?:-->|$)/g, "").replace(/<script\b[\s\S]*?(?:<\/script\s*>|$)/gi, "");
  return /<!doctype\s+html|<html[\s>]|<body[\s>]/i.test(markup);
}

/** Not a page of its own: a script that Studio wrapped, or a part of a page such as one button (REQ-STUDIO-PIECE-KEEPS-PAGE). */
export function isPagePiece(html: string): boolean {
  return html.startsWith(WRAPPER_HEAD) || !isDocument(html);
}

/** Code blocks of a script language, closed or still being written. A page inside one is that script's text. */
const SCRIPT_BLOCK = /(^|\n)[ \t]*```[ \t]*(?:javascript|js|jsx|mjs|cjs|typescript|ts|tsx)\b[^\n]*(?:\n[\s\S]*?(?:\n[ \t]*```[ \t]*(?=\n|$)|$)|$)/gi;
const withoutScripts = (text: string) => text.replace(SCRIPT_BLOCK, "$1");
const htmlBlocks = (text: string) => [...withoutScripts(text).matchAll(/```(?:html|HTML)\s*\n([\s\S]*?)\n```/g)].map(m => m[1].trim());

/**
 * Pull renderable HTML out of an assistant message. Order of preference:
 *   1. ```html fenced block that is a full document (has <html> or <body>)
 *   2. Full <!doctype html...> document anywhere in the text, except inside a script block
 *   3. ```javascript or ```js block → wrap into a minimal HTML shell, unless `wrapJs` is false
 *      (a streaming probe: the reply is not finished) or the reply holds an html fragment
 * A fragment (an example in an explanation) is not a page, and a js block beside one is part of the
 * same example, whatever their order in the reply.
 * Returns null if nothing renderable found.
 */
export function extractRenderableHtml(text: string, opts?: { wrapJs?: boolean }): string | null {
  const blocks = htmlBlocks(text);
  const page = blocks.find(isDocument);
  if (page) return page;

  const doctype = /<!doctype\s+html[\s\S]*?<\/html\s*>/i.exec(withoutScripts(text));
  if (doctype) return doctype[0];

  if (blocks.length || opts?.wrapJs === false) return null;

  const jsFence = /```(?:javascript|js)\s*\n([\s\S]*?)\n```/.exec(text);
  return jsFence ? wrapScript(jsFence[1].trim()) : null;
}

/** What the run button runs: as above, or else the answer's first html fragment. */
export function extractRunnableHtml(text: string): string | null {
  return extractRenderableHtml(text) ?? htmlBlocks(text)[0] ?? null;
}
