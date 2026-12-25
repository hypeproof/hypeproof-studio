// REQ-STUDIO-CLEAR-CLASS-COMPUTER: every word of "이 컴퓨터 비우기". No Node and no vscode: the settings sheet draws from here too.
import type { ClearPlan, ClearRefusal } from './clearComputer';
import type { ClearResult } from './clearComputerHelper';
import type { LeftOutFile } from './workExport';

export const CLEAR_WORD = '비우기';
export const CLEAR_COPY = {
  section: '수업 컴퓨터 · 선생님용',
  button: '이 컴퓨터 비우기',
  hint: '수업이 끝난 뒤, 이 컴퓨터에 남은 글과 작품을 모두 지워요.',
  question: '이 컴퓨터의 수업 작업을 모두 지울까요?',
  save: '파일로 저장하기',
  next: '계속',
  typeTitle: '정말 비울까요?',
  type: '지우면 되돌릴 수 없어요. 앱이 한 번 닫혔다가 다시 열려요. 계속하려면 ‘비우기’라고 써 주세요.',
  wrongWord: '‘비우기’라고 똑같이 써 주세요. 그만두려면 Esc를 눌러 주세요.',
  sessionOpen: '수업이 아직 열려 있어요. 선생님이 수업을 끝낸 뒤에 비울 수 있어요. 아무것도 지우지 않았어요.',
  sessionUnknown: '수업이 끝났는지 확인하지 못했어요.',
  asking: '수업이 끝났는지 확인하고 있어요',
  shared: '여러 사람이 돌려 쓰는 수업 컴퓨터를 비우는 버튼이에요. 혼자 쓰는 컴퓨터라면 ‘취소’를 눌러 주세요.',
  busy: 'AI가 아직 답하고 있어요. 답이 끝난 뒤에 다시 눌러 주세요.',
  queued: '아직 보내지 않은 메시지가 있어요. 보내거나 지운 뒤에 다시 눌러 주세요.',
  unsaved: '저장하지 않은 파일이 열려 있어요. 저장하거나 닫은 뒤에 다시 눌러 주세요.',
  updating: 'Studio가 업데이트를 설치하는 중이에요. 끝난 뒤에 다시 눌러 주세요.',
  notStarted: '비우기를 시작하지 못했어요. 아무것도 지우지 않았어요. 잠시 뒤 다시 눌러 주세요.',
  notHere: '이 컴퓨터에서는 비우기를 쓸 수 없어요. 아무것도 지우지 않았어요.',
  again: '다시 비우기',
  close: '닫기',
} as const;
export const CLEAR_REFUSED: Record<ClearRefusal, string> = {
  account: '이 컴퓨터에 개인 계정이 로그인돼 있어서 비울 수 없어요. 아무것도 지우지 않았어요.',
  accountBefore: '이 컴퓨터에서 개인 계정으로 로그인한 적이 있어서 비울 수 없어요. 그 사람의 작업이 남아 있을 수 있어요. 아무것도 지우지 않았어요.',
  personal: '이 컴퓨터에는 수업이 아닌 개인 작업도 있어서 비울 수 없어요. 아무것도 지우지 않았어요.',
  teacher: '이 컴퓨터에 강사용 연결이 남아 있어서 비울 수 없어요. 먼저 강사 모드나 리허설을 끝내 주세요. 아무것도 지우지 않았어요.',
  unknown: '누구의 것인지 알 수 없는 작업이 이 컴퓨터에 있어서 비울 수 없어요. 아무것도 지우지 않았어요.',
  none: '이 컴퓨터에는 지울 수업 작업이 없어요.',
};
export const CLEAR_ELSEWHERE = '백업(타임머신, 클라우드), 서버의 수업 기록, 만든 링크, 따로 저장한 파일(보통 바탕 화면이나 다운로드 폴더), 터미널에 직접 친 글의 기록은 여기서 지워지지 않아요.';
const several = (names: string[], max: number) => names.length <= max ? names : [...names.slice(0, max), `그 밖에 ${names.length - max}개`];
const count = (f: { files: number; more: boolean }) => f.more ? `파일 ${f.files.toLocaleString('ko-KR')}개 이상` : `파일 ${f.files.toLocaleString('ko-KR')}개`;
/** What the file of one folder holds: the files it leaves out ('' for a name that is not shown), and whether the conversation is in it. */
export interface SavedFolder { leftOut: LeftOutFile[]; chat: boolean }
const PAGE = /\.html?$/i;
/** After 파일로 저장하기: what is not in the files, because the originals go with the next press. */
function savedLines(plan: ClearPlan, saved: ReadonlyMap<string, SavedFolder>): string[] {
  const not = plan.shown.filter(f => !saved.has(f.path));
  const pages = (a: LeftOutFile, b: LeftOutFile) => Number(PAGE.test(b.name)) - Number(PAGE.test(a.name));
  // Pages first, and the folders in turn: one folder with many files must not hide the other learner's page.
  const out = plan.shown.flatMap(f => [...saved.get(f.path)?.leftOut ?? []].sort(pages).map((o, turn) => ({ ...o, folder: f.name, turn }))).sort((a, b) => pages(a, b) || a.turn - b.turn);
  const lines = not.length ? [`아직 파일로 저장하지 않은 폴더: ${several(not.map(f => f.name), 3).join(', ')}`] : [];
  if (out.length) lines.push(`저장한 파일에 빠진 것이 있어요: ${out.slice(0, 5).map(o => `${o.name.replace(/\p{C}/gu, '') || '(이름을 표시하지 않음)'} (${o.folder})`).join(', ')}${out.length > 5 ? ` 외 ${out.length - 5}개` : ''}. 이유는 ZIP 안의 ‘내보내기-안내.txt’에 있어요.`);
  if (out.some(o => o.login && PAGE.test(o.name))) lines.push('빠진 화면이 필요하면 ‘취소’를 누르고, 이 컴퓨터의 작업 폴더에서 그 파일을 직접 복사해 주세요.'); // the class is over: Studio does not open the activity any more
  if (!lines.length) lines.push('작업 폴더를 모두 파일로 저장했어요.');
  if (plan.shown.some(f => saved.get(f.path)?.chat === false)) lines.push('대화는 지금 열린 작업의 것만 파일에 들어 있어요.');
  return lines;
}
/** Step 1: everything that goes, with numbers a person can compare with what they know. */
export function clearDetail(plan: ClearPlan, saved?: ReadonlyMap<string, SavedFolder>): string {
  const total = plan.shown.reduce((sum, f) => ({ files: sum.files + f.files, more: sum.more || f.more }), { files: 0, more: false });
  const lines = [...(plan.sessionUnknown ? [CLEAR_COPY.sessionUnknown] : []), CLEAR_COPY.shared, '', `수업 자리 ${plan.seats}개의 작품, 대화, 기록이 모두 지워져요. 작업 폴더는 ${plan.folders.length}개, ${count(total)}예요.`];
  lines.push(...several(plan.shown.map(f => `· ${f.name}: ${count(f)}`), 6));
  if (plan.unsent) lines.push(`아직 보내지 않은 수업 기록 ${plan.unsent}개도 함께 지워져요.`);
  if (plan.unsaved) lines.push(`쓰다가 저장하지 않은 파일 ${plan.unsaved}개도 함께 지워져요.`);
  if (plan.stay.length) lines.push(`그대로 두는 폴더(Studio가 이 수업에 만든 폴더인지 확인할 수 없어요): ${several(plan.stay, 5).join(', ')}`);
  lines.push('', ...(saved ? savedLines(plan, saved) : []), ...(saved && plan.shown.every(f => saved.get(f.path)?.leftOut.length === 0) ? [] : ['작품을 파일로 저장했는지 먼저 확인해 주세요.']));
  return lines.join('\n');
}
/** What Studio says about the last run. `done` is said only when the second look found nothing. */
export function clearNotice(result: ClearResult): { title: string; detail: string; again: boolean } {
  const kept = several(result.skipped.map(s => s.path), 5).join(', ');
  const stayed = kept ? `\n그대로 둔 폴더(Studio가 이 수업에 만든 폴더인지 확인할 수 없어요): ${kept}` : '';
  switch (result.state) {
    case 'done': if (result.partial) return { title: '남은 것을 지웠어요', detail: '아직 이 컴퓨터를 다 비운 것은 아니에요. ‘이 컴퓨터 비우기’를 한 번 더 눌러 주세요.', again: false };
      // A folder that stayed can hold class work, so this is not "all of it".
      if (kept) return { title: '그대로 둔 폴더가 있어요', detail: `Studio 안의 수업 작업은 남아 있지 않아요. 아래 폴더는 직접 확인하고 지워 주세요.${stayed}\n${CLEAR_ELSEWHERE}`, again: false };
      return { title: '다 비웠어요', detail: `다시 살펴보니 수업 작업이 남아 있지 않아요. 다음 사람이 참여 코드를 넣고 시작할 수 있어요.\n${CLEAR_ELSEWHERE}`, again: false };
    case 'not-closed': return { title: '비우지 않았어요', detail: 'Studio가 닫히지 않아서 아무것도 지우지 않았어요. 다른 Studio 창을 닫고 다시 눌러 주세요.', again: false };
    case 'in-use': return { title: '비우지 않았어요', detail: `다른 프로그램이 파일을 쓰고 있어서 아무것도 지우지 않았어요. 그 프로그램을 닫고 다시 눌러 주세요.${result.held ? `\n쓰고 있는 곳: ${result.held.path}` : ''}`, again: false };
    case 'refused': return { title: '비우지 않았어요', detail: `지우면 안 되는 곳이 목록에 있어서 아무것도 지우지 않았어요.${kept ? `\n${kept}` : ''}`, again: false };
    case 'deleting': return { title: '비우기가 중간에 멈췄어요', detail: '남은 것을 마저 지울 수 있어요.', again: true };
    case 'left': return { title: '다 지우지 못했어요', detail: `남은 것: ${several(result.left, 5).join(', ')}\n이 파일을 쓰는 프로그램을 닫고 ‘다시 비우기’를 눌러 주세요.${stayed}`, again: true };
  }
}
