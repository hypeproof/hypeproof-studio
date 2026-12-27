/** Presentation only. Shell policy and the exact-command allow store stay in the host. */
/**
 * The heading is fixed app copy chosen by request kind, never request text. The SDK's
 * description is `${toolName}: ${command}` (English tool name, the command repeated, no purpose),
 * and a model-written description in an approval heading would be a persuasion vector.
 */
export type CommandApprovalPurpose = 'shell' | 'destructive' | 'unrecognized' | 'outward';
export const COMMAND_APPROVAL_PURPOSE: Readonly<Record<CommandApprovalPurpose, string>> = {
  shell: '코치가 명령을 실행하려고 해요',
  destructive: '코치가 위험한 명령을 실행하려고 해요',
  unrecognized: '코치가 알 수 없는 도구를 쓰려고 해요',
  outward: '코치가 이 컴퓨터 밖으로 보내는 명령을 실행하려고 해요',
};
/** Any value the table does not know reads as the unrecognized phrase: fail toward caution. */
export const commandApprovalPurposeText = (purpose: unknown): string =>
  typeof purpose === 'string' && Object.prototype.hasOwnProperty.call(COMMAND_APPROVAL_PURPOSE, purpose)
    ? COMMAND_APPROVAL_PURPOSE[purpose as CommandApprovalPurpose] : COMMAND_APPROVAL_PURPOSE.unrecognized;
/** The kind comes from the request shape: a shell request without a string command is an unrecognized tool. */
export const commandApprovalPurposeFor = (payload: unknown, destructive: boolean): CommandApprovalPurpose =>
  typeof (payload as { command?: unknown } | null | undefined)?.command !== 'string' ? 'unrecognized' : destructive ? 'destructive' : 'shell';
/** The AI turn's stated purpose from the request payload; undefined when there is none (never invented). */
export const commandApprovalReasonFor = (payload: unknown): string | undefined => {
  const reason = (payload as { reason?: unknown } | null | undefined)?.reason;
  return typeof reason === 'string' && reason.trim() ? reason.trim() : undefined;
};
/**
 * One plain line on what a command does. Read-only is claimed only for a short allowlist of known read-only commands
 * run alone: no redirection (quoted or not), no -o/--output style flag, no pipe, chain or substitution. Everything else,
 * including every unknown command, reads as may-change-files. Flags are not classified one by one.
 */
export const COMMAND_DESCRIPTION = { readOnly: '파일을 바꾸지 않고 읽기만 하는 명령이에요.', mayChange: '파일을 바꿀 수 있는 명령이에요.' } as const;
const READ_ONLY_COMMANDS = new Set(['ls', 'cat', 'pwd', 'head', 'tail', 'wc', 'date', 'whoami', 'which']);
export function describeCommand(command: unknown): string {
  const text = typeof command === 'string' ? command.trim() : '';
  const words = text.split(/\s+/);
  if (!text || !READ_ONLY_COMMANDS.has(words[0])) return COMMAND_DESCRIPTION.mayChange;
  if (/[<>|;&`$()\\\n\r]/.test(text)) return COMMAND_DESCRIPTION.mayChange;
  if (words.some(w => /^-o/i.test(w) || /^--out/i.test(w))) return COMMAND_DESCRIPTION.mayChange;
  return COMMAND_DESCRIPTION.readOnly;
}
/**
 * Compact coach layout only (`ux.coach_layout: 'compact'`): the destructive prompt reads as a calm question plus one
 * small line on when the command can be risky. Wording only: the classification, the buttons and the approval
 * logic are untouched. The prompt carries no reason code (the classifier answers yes or no), so the line is chosen
 * from the command's own shape; when the shape says nothing specific the general sentence is used.
 */
export const COMPACT_DESTRUCTIVE_TITLE = '이 명령을 실행할까요?';
export const COMPACT_DESTRUCTIVE_NOTE = {
  run: '내려받은 것을 바로 실행하는 경우 내용을 확인할 수 없어 위험할 수 있습니다.',
  remove: '파일을 지우거나 옮기거나 덮어쓰는 경우 되돌리기 어려워 위험할 수 있습니다.',
  chain: '여러 명령을 이어 붙인 경우 그중에 파일을 지우거나 덮어쓰는 명령이 섞여 있으면 위험할 수 있습니다.',
  general: '파일을 지우거나 덮어쓰는 명령이면 되돌리기 어려울 수 있습니다.',
} as const;
export function compactDestructiveNote(command: unknown): string {
  const text = typeof command === 'string' ? command.replace(/'[^']*'/g, ' ').replace(/"[^"]*"/g, ' ') : '';
  if (/\b(curl|wget)\b[^\n]*\|\s*(sudo\s+)?(ba|z|da)?sh\b|\|\s*(iex|Invoke-Expression)\b/i.test(text)) return COMPACT_DESTRUCTIVE_NOTE.run;
  if (/(^|[;&|(\s])(sudo\s+)?(rm|rmdir|unlink|shred|mv|truncate)\s/.test(text)
    || /\bgit\s+(reset\s+--hard|clean\b|push\b[^\n]*(--force|\s-f\b))/.test(text)
    || /(?<![2-9&>])>(?!>)\s*(?!\/dev\/null|\/tmp\/|&)[^\s|&;]/.test(text)) return COMPACT_DESTRUCTIVE_NOTE.remove;
  if (/&&|\|\||;|\||\n/.test(text.trim())) return COMPACT_DESTRUCTIVE_NOTE.chain;
  return COMPACT_DESTRUCTIVE_NOTE.general;
}
/**
 * DEC-11e — set on an outward command under auto: where it sends (destination keys, never credentials) and
 * whether allowing it remembers them. An empty list means the destination could not be read (asked every time).
 */
export interface CommandApprovalOutward { destinations: string[]; remembers: boolean }
export interface CommandApprovalPrompt { id: string; purpose: CommandApprovalPurpose; command: string; destructive: boolean; rememberAllowed: boolean; outward?: CommandApprovalOutward; /** The AI's stated purpose; absent when it gave none. */ reason?: string }
export type CommandApprovalChoice = 'allow' | 'deny' | 'remember';
export class CommandApprovalRequest {
  private pending?: { prompt: CommandApprovalPrompt; scope: string; finish(choice: CommandApprovalChoice): void };
  private readonly ports: { scope(): string; present(prompt: CommandApprovalPrompt | null): Promise<boolean | void>; expired?(id: string): void; refused?(id: string): void };
  private readonly timeoutMs: number;
  constructor(ports: { scope(): string; present(prompt: CommandApprovalPrompt | null): Promise<boolean | void>; expired?(id: string): void; refused?(id: string): void }, timeoutMs = 180_000) { this.ports=ports; this.timeoutMs=timeoutMs; }
  confirm(prompt: CommandApprovalPrompt): Promise<CommandApprovalChoice> {
    this.invalidate();
    if (this.pending || !prompt.id) return Promise.resolve('deny');
    const frozen = structuredClone(prompt), scope = this.ports.scope();
    return new Promise(resolve => {
      const timer = setTimeout(() => this.expire(), this.timeoutMs);
      this.pending = { prompt: frozen, scope, finish: choice => { clearTimeout(timer); this.pending = undefined; void this.ports.present(null).catch(() => {}); resolve(choice); } };
      void this.ports.present(frozen).then(shown => { if (shown !== true && this.pending?.prompt.id === frozen.id) this.cancel(); }).catch(() => { if (this.pending?.prompt.id === frozen.id) this.cancel(); });
    });
  }
  respond(id: unknown, choice: unknown): void {
    const pending = this.pending;
    if (!pending || id !== pending.prompt.id) return;
    if (pending.scope !== this.ports.scope()) { this.cancel(); return; }
    // #3594 — a learner's refusal is recorded once; a cancel (turn end) never reaches here.
    if (choice === 'deny') this.ports.refused?.(pending.prompt.id);
    if (choice === 'deny' || choice === 'allow') pending.finish(choice);
    else if (choice === 'remember' && pending.prompt.rememberAllowed && !pending.prompt.destructive) pending.finish('remember');
  }
  invalidate(): void { if (this.pending && this.pending.scope !== this.ports.scope()) this.cancel(); }
  cancel(): void { this.pending?.finish('deny'); }
  /** #3586 — a window that ran out reports its id once, then refuses as a cancel does. */
  private expire(): void { const id = this.pending?.prompt.id; if (id !== undefined) this.ports.expired?.(id); this.cancel(); }
}
