// REQ-STUDIO-LINK-BUTTON — what the form "사용자 테스트용으로 공개" starts with, so that nobody has to invent a hypothesis or a
// criterion to show a page to the next table. The person's own words come first; every line can be changed before it is sent.
// Pure: no node or vscode imports.
import { METHOD_CHOICES, type PublishStart } from "./publishView.ts";

export const START_TEXT = {
  hypothesis: "처음 보는 사람도 도움 없이 이 화면을 쓸 수 있다",
  question: "처음 보는 사람이 어디에서 막히나요?",
  criteria: "한 명 이상이 도움 없이 끝까지 해 본다",
} as const;
const MAX = 300;

/** One plain line of a markdown text: no list mark, no emphasis. */
const plain = (line: string) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").replace(/\*\*|__|`/g, "").trim();

/** The hypothesis the pair wrote into brief.md: "가설: …", or the first line under a heading that names it. Null when there is none. */
export function hypothesisInBrief(text: string | null | undefined): string | null {
  const lines = (text ?? "").split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    const heading = /^#{1,6}\s/.test(line);
    if (heading ? !line.includes("가설") : !/^가설[^:：]{0,12}[:：]/.test(plain(line))) continue;
    const said = heading ? lines.slice(i + 1).find((l) => l.trim()) ?? "" : plain(line).replace(/^[^:：]*[:：]/, "");
    const value = /^#{1,6}\s/.test(said) ? "" : plain(said).replace(/^가설[^:：]{0,12}[:：]\s*/, "").trim();
    if (value) return value.slice(0, MAX);
  }
  return null;
}

/**
 * The same test again when this week has one (the page was repaired); otherwise the project's newest hypothesis, the one in
 * brief.md, and only then a sentence of Studio. The learner's own goal is not used: it stays on this device (studentGoal.ts).
 */
export function publishStart(from: {
  week: number;
  /** In the Service's order, oldest first. */
  experiments: readonly { week: number; question: string; method: string; success_criteria: string[]; hypothesis_id: string }[];
  hypotheses: readonly { id: string }[];
  brief?: string | null;
}): PublishStart {
  const words = { question: START_TEXT.question as string, method: METHOD_CHOICES[0].id as string, criteria: START_TEXT.criteria as string };
  const known = (id: string | undefined) => !!id && from.hypotheses.some((h) => h.id === id);
  const last = from.experiments.filter((e) => e.week === from.week && known(e.hypothesis_id)).at(-1);
  if (last) return { source: "test", hypothesis_id: last.hypothesis_id, hypothesis: "", question: last.question, method: last.method, criteria: last.success_criteria.join("\n") };
  const newest = from.hypotheses.at(-1);
  if (newest) return { ...words, source: "hypothesis", hypothesis_id: newest.id, hypothesis: "" };
  const brief = hypothesisInBrief(from.brief);
  return { ...words, source: brief ? "brief" : "studio", hypothesis_id: "", hypothesis: brief ?? START_TEXT.hypothesis };
}
