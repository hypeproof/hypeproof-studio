import { storedShell } from '../../src/shellDisplay';
import type { ChatMessage } from '../../src/protocol';
import { stripLeadingGlyph } from './glyphIcon';

/**
 * UX W12: the tool steps of one turn are drawn as ONE collapsible group, above the answer. A turn is the run of
 * lines after a question up to the next question. A completed group's anchor is no later than its final
 * answer, including histories whose last tool row was saved after that answer. Interim sentences keep
 * their text and lose their copy button, so the turn has one copy action (the answer's).
 * Legacy tool records without a question retain their standalone presentation.
 */
export interface ToolGroupPlan {
  /** Render anchor id (first step or final answer) -> steps in transcript order. */
  groups: Map<string, ChatMessage[]>;
  /** Every step id that belongs to a group (the first one included). */
  grouped: Set<string>;
  /** Assistant lines that are not the last of a turn that has a group. */
  interim: Set<string>;
}

export function planToolGroups(items: ChatMessage[], isLoose: (m: ChatMessage) => boolean, streaming = false, liveBefore?: ReadonlySet<string>): ToolGroupPlan {
  const plan: ToolGroupPlan = { groups: new Map(), grouped: new Set(), interim: new Set() };
  let turn: ChatMessage[] = [];
  let hasQuestion = false;
  const close = (active = false) => {
    const steps = turn.filter(m => m.role === 'tool' && m.tool && !isLoose(m));
    if (steps.length > 0) {
      const said = turn.filter(m => m.role === 'assistant');
      const answer = said[said.length - 1];
      const anchor = !active && answer && turn.indexOf(answer) < turn.indexOf(steps[0]) ? answer : steps[0];
      plan.groups.set(anchor.id, steps);
      for (const step of steps) plan.grouped.add(step.id);
      const lastStep = turn.indexOf(steps[steps.length - 1]);
      for (const m of said) {
        // Only an active turn can still be waiting for its final answer after the last step.
        if (m !== answer || (active && turn.indexOf(m) < lastStep)) plan.interim.add(m.id);
      }
    }
    turn = [];
  };
  for (const m of items) {
    if (m.role === 'user') { close(); hasQuestion = true; continue; }
    // A stream started since these saved rows were loaded. Its new rows belong to the live
    // turn; older questionless rows (including updates of their IDs) remain standalone.
    if (!hasQuestion && liveBefore && !liveBefore.has(m.id)) hasQuestion = true;
    if (hasQuestion) turn.push(m);
  }
  close(streaming);
  return plan;
}

type Kind = 'edit' | 'look' | 'command' | 'other';
const kindOf = (m: ChatMessage): Kind => {
  const t = m.tool;
  if (!t) return 'other';
  if (t.shell || storedShell(t.label)) return 'command';
  const label = stripLeadingGlyph(t.label);
  if (/^파일 고치기/.test(label)) return 'edit';
  if (/^파일 (읽기|찾기)/.test(label)) return 'look';
  if (/^명령/.test(label)) return 'command';
  return 'other';
};

/** The one-line summary of a group, e.g. `파일 3개 고침 · 명령 1개 실행`. */
export function toolGroupSummary(steps: ChatMessage[]): string {
  const count: Record<Kind, number> = { edit: 0, look: 0, command: 0, other: 0 };
  const edited = new Set<string>();
  for (const step of steps) {
    const kind = kindOf(step);
    if (kind === 'edit') edited.add(step.tool!.label); else count[kind]++;
  }
  count.edit = edited.size;
  const parts = [
    count.edit && `파일 ${count.edit}개 고침`,
    count.look && `파일 ${count.look}개 확인`,
    count.command && `명령 ${count.command}개 실행`,
    count.other && (count.edit || count.look || count.command ? `다른 단계 ${count.other}개` : `작업 단계 ${count.other}개`),
  ].filter(Boolean);
  const running = steps.some(step => step.tool?.state === 'running');
  const failed = steps.some(step => step.tool?.state === 'error');
  return `${running ? '진행 중 · ' : ''}${parts.join(' · ')}${failed ? ' · 실패한 단계 있음' : ''}`;
}
