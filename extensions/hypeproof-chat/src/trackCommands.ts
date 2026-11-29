// REQ-STUDIO-TRACK-START / -BUILD / -RESET / -PACKAGE — the builder track's commands (hypeproof-service
// docs/requirements/tracks.md). The pattern choices are Service cards on the start page; these commands
// write the game's starting files, send the game's own files to HypeProof Foundry, clear the choices to
// choose again, and package the verified code as a demo, each only after the maker approves. Product Intent: human judgment stays visible — the maker
// decides what is written and what leaves the machine. Nothing here logs file contents.
import * as vscode from 'vscode';
import { AccountError, type AccountSession } from './accountSession';
import {
  TrackGameError, collectGameFiles, demoLove, newRequestId, parseBuild, parseTemplate, planDemoPackage, planTemplateWrite,
  sourceDigest, trackErrorMessage, waitForBuild, writeDemoPackage, writeTemplatePlan, type BuildOutcome,
} from './trackGame';
import { parseTrack } from './trackState';
import * as path from 'node:path';

export const TRACK_START_COMMAND = 'hypeproof-chat.track.start';
export const TRACK_BUILD_COMMAND = 'hypeproof-chat.track.build';
export const TRACK_RESET_COMMAND = 'hypeproof-chat.track.reset';
export const TRACK_PACKAGE_COMMAND = 'hypeproof-chat.track.package';
const CANCEL: vscode.MessageItem = { title: '취소', isCloseAffordance: true };
const MAKE: vscode.MessageItem = { title: '만들기' };
const SEND: vscode.MessageItem = { title: '보내기' };
const OPEN_START: vscode.MessageItem = { title: '시작 화면 열기' };
const RECHOOSE: vscode.MessageItem = { title: '다시 고르기' };
const VERIFY_AGAIN: vscode.MessageItem = { title: 'Foundry로 검증하기' };
const NO_FOLDER = '게임 파일을 둘 폴더를 먼저 열어 주세요. (파일 > 폴더 열기)';
const SIGN_IN = '시작 화면에서 계정으로 로그인한 뒤 다시 눌러 주세요.';
const MODAL_LIST = 20;

export interface TrackCommandDeps {
  accounts?: Pick<AccountSession, 'trackRequest'>;
  /** The coach's working folder; the first workspace folder when none. */
  folder(): string | undefined;
  /** REQ-STUDIO-FOLDER-CONSENT: a refusal sentence when this target may not be written. */
  writeRefusal?(target: string): string | null;
  /** The start page's card controller, when one exists. */
  refreshCards?(): Promise<void>;
  /** Tests shorten the wait. */
  wait?: { intervalMs: number; timeoutMs: number };
}

const workingFolder = (deps: TrackCommandDeps) => deps.folder() ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
function refusal(error: unknown): string {
  const code = error instanceof TrackGameError || error instanceof AccountError ? error.code : undefined;
  return trackErrorMessage(code) ?? (error instanceof AccountError ? error.message : '처리하지 못했어요. 잠시 뒤에 다시 시도해 주세요.');
}
const listed = (paths: string[]) => [...paths.slice(0, MODAL_LIST).map(p => '· ' + p), ...(paths.length > MODAL_LIST ? [`· 외 ${paths.length - MODAL_LIST}개`] : [])];

export async function startTrackGame(deps: TrackCommandDeps): Promise<void> {
  if (!deps.accounts) { void vscode.window.showWarningMessage(SIGN_IN); return; }
  const root = workingFolder(deps);
  if (!root) { void vscode.window.showWarningMessage(NO_FOLDER); return; }
  let plan: Awaited<ReturnType<typeof planTemplateWrite>>;
  try { plan = await planTemplateWrite(root, parseTemplate(await deps.accounts.trackRequest('/me/track/template')).files); }
  catch (error) { void vscode.window.showWarningMessage(refusal(error)); return; }
  if (!plan.write.length) { void vscode.window.showInformationMessage(`게임 파일 ${plan.skip.length}개가 이미 이 폴더에 있어요. 덮어쓰지 않고 그대로 뒀어요.`); return; }
  const refused = plan.write.map(f => deps.writeRefusal?.(f.target) ?? null).find(Boolean);
  if (refused) { void vscode.window.showWarningMessage(refused); return; }
  const choice = await vscode.window.showWarningMessage(`게임 파일 ${plan.write.length}개를 이 폴더에 만들까요?`, {
    modal: true,
    detail: [root, '', plan.skip.length ? `이미 있는 파일 ${plan.skip.length}개는 덮어쓰지 않고 그대로 둬요.` : '이미 있는 파일은 덮어쓰지 않아요.', '', '만들 파일:', ...listed(plan.write.map(f => f.path))].join('\n'),
  }, MAKE, CANCEL);
  if (choice !== MAKE) return;
  try {
    const { written, skipped } = await writeTemplatePlan(plan);
    void vscode.window.showInformationMessage(`게임 파일 ${written.length}개를 만들었어요${skipped.length ? `. 이미 있던 ${skipped.length}개는 그대로 뒀어요` : ''}. LÖVE가 설치돼 있으면 이 폴더의 터미널에서 \`love .\`로 게임을 실행해 볼 수 있어요.`);
  } catch (error) { void vscode.window.showWarningMessage(refusal(error)); }
}

function finished(outcome: BuildOutcome): string {
  if (outcome.outcome === 'passed') return 'Foundry 검증을 통과했어요. 결과는 시작 화면의 질문 카드에 있어요.';
  if (outcome.outcome === 'failed') return 'Foundry 검증이 끝났어요. 걸린 곳은 시작 화면의 질문 카드에 있어요.';
  if (outcome.outcome === 'timeout') return 'Foundry 검증이 아직 끝나지 않았어요. 끝나면 결과가 시작 화면의 질문 카드로 와요.';
  return '기다리기만 멈췄어요. 검증은 계속되고, 끝나면 결과가 시작 화면의 질문 카드로 와요.';
}

export async function buildTrackGame(deps: TrackCommandDeps): Promise<void> {
  const accounts = deps.accounts;
  if (!accounts) { void vscode.window.showWarningMessage(SIGN_IN); return; }
  const root = workingFolder(deps);
  if (!root) { void vscode.window.showWarningMessage(NO_FOLDER); return; }
  let collected: Awaited<ReturnType<typeof collectGameFiles>>;
  try { collected = await collectGameFiles(root); }
  catch (error) { void vscode.window.showWarningMessage(refusal(error)); return; }
  const count = Object.keys(collected.files).length, kb = Math.max(1, Math.ceil(collected.bytes / 1024));
  const choice = await vscode.window.showWarningMessage(`게임 파일 ${count}개(${kb}KB)를 HypeProof Foundry로 보내 검증할까요?`, {
    modal: true,
    detail: [root, '', '보내는 파일: conf.lua, main.lua, game/ 아래 .lua 파일만 (다른 파일은 보내지 않아요)',
      '코드는 이번 검증에만 쓰이고, 결과가 돌아오면 지워져요.', '결과는 시작 화면의 질문 카드로 와요.'].join('\n'),
  }, SEND, CANCEL);
  if (choice !== SEND) return;
  let id: string;
  try { id = parseBuild(await accounts.trackRequest('/me/track/builds', { request_id: newRequestId(), files: collected.files })).id; }
  catch (error) { void vscode.window.showWarningMessage(refusal(error)); return; }
  let outcome: BuildOutcome;
  try {
    outcome = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'HypeProof Foundry에서 검증하는 중', cancellable: true }, (progress, token) => waitForBuild({
      read: () => accounts.trackRequest(`/me/track/builds/${encodeURIComponent(id)}`),
      sleep: ms => new Promise<void>(resolve => {
        let timer: ReturnType<typeof setTimeout> | undefined, listener: vscode.Disposable | undefined;
        const done = () => { clearTimeout(timer); listener?.dispose(); resolve(); };
        listener = token.onCancellationRequested(done); timer = setTimeout(done, ms);
      }),
      cancelled: () => token.isCancellationRequested, now: Date.now,
      progress: status => progress.report({ message: status === 'leased' ? '게임을 돌려 보고 있어요' : '차례를 기다리고 있어요' }),
      ...(deps.wait ?? {}),
    }));
  } catch (error) { void vscode.window.showWarningMessage(refusal(error)); return; }
  if (outcome.outcome === 'passed' || outcome.outcome === 'failed') await deps.refreshCards?.().catch(() => undefined);
  const pick = await vscode.window.showInformationMessage(finished(outcome), OPEN_START);
  if (pick === OPEN_START) await vscode.commands.executeCommand('hypeproof-chat.start');
}

/** REQ-STUDIO-TRACK-RESET — clears the answered choices (the hook and builds stay) so the question cards ask again. */
export async function resetTrackChoices(deps: TrackCommandDeps): Promise<void> {
  if (!deps.accounts) { void vscode.window.showWarningMessage(SIGN_IN); return; }
  const choice = await vscode.window.showWarningMessage('고른 카드를 지우고 다시 고를까요?', { modal: true, detail: '만든 게임 파일과 검증 기록은 그대로예요.' }, RECHOOSE, CANCEL);
  if (choice !== RECHOOSE) return;
  try {
    const result = await deps.accounts.trackRequest('/me/track/reset', {});
    if (!result || result.ok !== true) throw new Error('Invalid reset response');
  } catch (error) { void vscode.window.showWarningMessage(refusal(error)); return; }
  await deps.refreshCards?.().catch(() => undefined);
  void vscode.window.showInformationMessage('고른 카드를 지웠어요. 시작 화면의 질문 카드에서 다시 골라 주세요.');
}

/**
 * REQ-STUDIO-TRACK-PACKAGE — a demo `.love` of exactly the code Foundry verified: the folder's game files must
 * give the newest passed build's `verify.source_digest`. A changed file writes nothing and offers to verify again.
 */
export async function packageTrackGame(deps: TrackCommandDeps): Promise<void> {
  if (!deps.accounts) { void vscode.window.showWarningMessage(SIGN_IN); return; }
  const root = workingFolder(deps);
  if (!root) { void vscode.window.showWarningMessage(NO_FOLDER); return; }
  let files: Record<string, string>, verified: string | null | undefined, target: string;
  try {
    const latest = parseTrack(await deps.accounts.trackRequest('/me/track'))?.latestBuild;
    verified = latest?.status === 'passed' ? latest.sourceDigest : undefined;
    if (!verified) { void vscode.window.showWarningMessage(trackErrorMessage('no_passed_build')!); return; }
    files = (await collectGameFiles(root)).files;
    if (sourceDigest(files) !== verified) {
      const pick = await vscode.window.showWarningMessage('Foundry가 검증한 뒤에 코드가 바뀌었어요. 데모 파일은 검증한 코드로만 만들어요. 바뀐 코드로 다시 검증할까요?', VERIFY_AGAIN);
      if (pick === VERIFY_AGAIN) await vscode.commands.executeCommand(TRACK_BUILD_COMMAND);
      return;
    }
    target = await planDemoPackage(root);
  } catch (error) { void vscode.window.showWarningMessage(refusal(error)); return; }
  const refused = deps.writeRefusal?.(path.join(root, ...target.split('/'))) ?? null;
  if (refused) { void vscode.window.showWarningMessage(refused); return; }
  const choice = await vscode.window.showWarningMessage(`검증된 데모 파일 ${target}을 만들까요?`, {
    modal: true,
    detail: [root, '', `Foundry가 검증한 코드와 같아요 (${verified.slice(0, 19)}…).`, 'game/build.lua는 데모 빌드로 바꿔 넣어요. 이미 있는 파일은 덮어쓰지 않아요.'].join('\n'),
  }, MAKE, CANCEL);
  if (choice !== MAKE) return;
  try {
    const written = await writeDemoPackage(root, target, demoLove(files));
    void vscode.window.showInformationMessage(`Foundry가 검증한 코드와 같아요. 데모 파일: ${written}. LÖVE가 설치돼 있으면 \`love ${written}\`로 실행해 볼 수 있어요.`);
  } catch (error) { void vscode.window.showWarningMessage(refusal(error)); }
}

export function registerTrackCommands(context: vscode.ExtensionContext, deps: TrackCommandDeps): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(TRACK_START_COMMAND, () => startTrackGame(deps)),
    vscode.commands.registerCommand(TRACK_BUILD_COMMAND, () => buildTrackGame(deps)),
    vscode.commands.registerCommand(TRACK_RESET_COMMAND, () => resetTrackChoices(deps)),
    vscode.commands.registerCommand(TRACK_PACKAGE_COMMAND, () => packageTrackGame(deps)),
  );
}
