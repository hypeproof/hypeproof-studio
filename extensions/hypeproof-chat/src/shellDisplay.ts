import type { ShellPresentation } from './shellPresentation';
/** The original command, kept on its own last line (JSON, so its real line breaks stay one line) for 명령 복사 after a reopen. */
const RAW_LINE = '원본 명령: ';
/**
 * Keep the task-file schema readable by older builds: the existing label is plain text. A command whose original
 * differs from the drawn one adds one more line; an older build shows that label as a plain tool line.
 */
export function shellLabel(shell: ShellPresentation): string {
  return `${shell.purpose}\n$ ${shell.command}${shell.folder !== undefined ? `\n폴더: ${shell.folder}` : ''}${shell.raw !== undefined ? `\n${RAW_LINE}${JSON.stringify(shell.raw)}` : ''}`;
}
/** A label stored before the original was kept has no original line: the row copies its displayed text. */
export function storedShell(label: string): ShellPresentation | undefined {
  const lines = label.split('\n');
  let raw: string | undefined;
  if (lines.length >= 3 && lines[lines.length - 1].startsWith(RAW_LINE)) {
    try { raw = JSON.parse(lines.pop()!.slice(RAW_LINE.length)); } catch { return; }
    if (typeof raw !== 'string') return;
  }
  if ((lines.length !== 2 && lines.length !== 3) || !lines[1].startsWith('$ ') || (lines.length === 3 && !lines[2].startsWith('폴더: '))) return;
  return { purpose: lines[0], command: lines[1].slice(2), ...(lines.length === 3 ? { folder: lines[2].slice(4) } : {}), collapsed: true, ...(raw !== undefined ? { raw } : {}) };
}
