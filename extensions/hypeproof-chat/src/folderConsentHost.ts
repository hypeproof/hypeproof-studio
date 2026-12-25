// Host wiring for REQ-STUDIO-FOLDER-CONSENT (CGP-KNOW-R-010). The decisions are pure in
// folderConsent.ts; this file only reads the window's folder and activity, asks with a
// native modal, stores the answer in globalState, and answers the one write question
// (`folderWriteRefusal`) every host-side write into the open folder asks first.

import * as path from "node:path";
import * as vscode from "vscode";
import { activityConnections } from "./activityConnections";
import {
  canonicalFolder,
  emptyFolderIdentity,
  FOLDER_CONSENT_COMMAND_TITLE,
  FOLDER_CONSENT_KEY,
  FOLDER_CONSENT_LABEL,
  FOLDER_CONSENT_ORDER,
  FOLDER_CONSENT_TITLE,
  FOLDER_CONSENT_UNDECIDED,
  folderConsentApplies,
  folderConsentDecision,
  folderConsentDetail,
  folderConsentEntry,
  folderNoAiCopy,
  folderReadOnlyNotice,
  folderWriteAllowed,
  forgetFolderConsent,
  isInsideFolder,
  narrowForFolder,
  readFolderConsent,
  readFolderConsentAt,
  servedHome,
  writeFolderConsent,
  type FolderConsentLevel,
} from "./folderConsent.ts";
import { masDistribution } from "./distribution.ts";
import type { ResolvedProfile } from "./protocol";
import { isFreeSeat } from "./seatVocabulary";
import { TurnToolModeError } from "./turnTools";

/** A refused turn. Extends TurnToolModeError so the send path keeps the input and shows the copy. */
export class FolderConsentRefusal extends TurnToolModeError {}

export interface FolderConsentOpts { servedRoot: string | null | undefined; instructor?: boolean }

const tryCanon = (p: string | null | undefined): string | undefined => {
  if (!p) return undefined;
  try { return canonicalFolder(p); } catch { return undefined; }
};

/** The canonical spelling of a path that may not exist yet: its nearest existing ancestor, resolved. */
function canonTarget(p: string): string {
  let probe = path.resolve(p);
  const rest: string[] = [];
  for (;;) {
    const c = tryCanon(probe);
    if (c) return path.join(c, ...rest.reverse());
    const up = path.dirname(probe);
    if (up === probe) return path.resolve(p);
    rest.push(path.basename(probe));
    probe = up;
  }
}

interface Scope { activityId?: string; folder: string; home?: string }

function scopeFor(context: vscode.ExtensionContext, profile: ResolvedProfile, servedRoot: string | null | undefined, target?: string): Scope | undefined {
  // A folder that cannot be resolved is still keyed (never skipped): unresolved means ask.
  // `target` is a folder the task is about to move to (REQ-STUDIO-MISSING-TASK-FOLDER), not yet open.
  const open = target ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const folder = tryCanon(open) ?? (open ? path.resolve(open) : undefined);
  if (!folder) return undefined;
  const activityId = activityConnections(context)?.current?.id ?? profile.activity_id ?? undefined;
  // A home that does not exist yet is still compared exactly.
  const raw = servedHome(servedRoot);
  const home = raw ? canonTarget(raw) : undefined;
  return { ...(activityId ? { activityId } : {}), folder, ...(home ? { home } : {}) };
}

type FolderConsentPresenter = (folder: string) => Promise<FolderConsentLevel | undefined>;
let presenter: FolderConsentPresenter | undefined;
const changed = new Set<() => void>();
export function setFolderConsentPresenter(next: FolderConsentPresenter) {
  presenter = next;
  return { dispose() { if (presenter === next) presenter = undefined; } };
}
export function onFolderConsentChanged(listener: () => void) {
  changed.add(listener); return { dispose() { changed.delete(listener); } };
}

async function ask(folder: string): Promise<FolderConsentLevel | undefined> {
  // A registered panel owns the interaction; hidden/closed panels refuse rather than falling through.
  if (presenter) return presenter(folder);
  const picked = await vscode.window.showWarningMessage(
    FOLDER_CONSENT_TITLE,
    { modal: true, detail: folderConsentDetail(folder, masDistribution()) },
    ...FOLDER_CONSENT_ORDER.map((level) => FOLDER_CONSENT_LABEL[level]),
  );
  return FOLDER_CONSENT_ORDER.find((level) => FOLDER_CONSENT_LABEL[level] === picked);
}

/**
 * REQ-STUDIO-MAS-FREE-START — grants written for a picked folder that do not count: not stored yet, or
 * taken back. VS Code's Memento shows a new value before it is stored and keeps showing it when the save
 * is refused, so a readable grant alone is not an answer. `written` is the exact entry: a choice the
 * person makes later is another entry and counts.
 */
interface PickedGrant { activityId: string; folder: string; written: string }
const withheld = new Set<PickedGrant>();

/** Every read of the remembered choices, and the base of every write, so a withheld grant is never stored again. */
function consentStore(context: vscode.ExtensionContext): unknown {
  let store: unknown = context.globalState.get(FOLDER_CONSENT_KEY);
  for (const { activityId, folder, written } of withheld) {
    if (JSON.stringify(folderConsentEntry(store, activityId, folder)) === written) store = forgetFolderConsent(store, activityId, folder);
  }
  return store;
}

function notifyChanged(): void {
  for (const listener of changed) { try { listener(); } catch { /* notification cannot alter a stored decision */ } }
}

async function remember(context: vscode.ExtensionContext, activityId: string, folder: string, level: FolderConsentLevel): Promise<void> {
  await context.globalState.update(FOLDER_CONSENT_KEY, writeFolderConsent(consentStore(context), activityId, folder, level));
  notifyChanged();
}

/**
 * REQ-STUDIO-MAS-FREE-START — the empty folder the person has just picked to start in: there is nothing
 * in it to read or change, so the pick is the answer and no question follows. `picked` is its
 * `emptyFolderIdentity` from the moment of the pick; the folder must still be that one and still be
 * empty. Whatever is already stored for it stays, also "AI 안 씀". Written as the ordinary remembered
 * choice, so "이 폴더의 AI 권한 바꾸기" changes it.
 *
 * The grant counts only once it is stored. A refused save takes it back at once and only asks.
 * Returns how to take it back when the entry fails later; neither call rejects.
 */
export async function rememberPickedFolder(context: vscode.ExtensionContext, activityId: string, root: string, picked: string): Promise<(() => Promise<void>) | undefined> {
  const folder = tryCanon(root), before = consentStore(context);
  if (!folder || emptyFolderIdentity(folder) !== picked || folderConsentEntry(before, activityId, folder) !== undefined) return undefined;
  const next = writeFolderConsent(before, activityId, folder, "full");
  const grant: PickedGrant = { activityId, folder, written: JSON.stringify(folderConsentEntry(next, activityId, folder)) };
  const takeBack = async (): Promise<void> => {
    withheld.add(grant);
    // Out of the Memento too: a later save of any other setting stores its whole state.
    try { await context.globalState.update(FOLDER_CONSENT_KEY, consentStore(context)); } catch { /* withheld: it does not count */ }
    notifyChanged();
  };
  withheld.add(grant);
  try { await context.globalState.update(FOLDER_CONSENT_KEY, next); } catch { await takeBack(); return undefined; }
  withheld.delete(grant);
  notifyChanged();
  return takeBack;
}

function decide(context: vscode.ExtensionContext, profile: ResolvedProfile | null | undefined, opts: FolderConsentOpts, target?: string) {
  const applies = !!profile && folderConsentApplies(profile, opts.instructor === true);
  const scope = applies && profile ? scopeFor(context, profile, opts.servedRoot, target) : undefined;
  // The store is read only for a seat and folder that can ask.
  if (!scope) return { scope, decision: { kind: "skip" } as const };
  return { scope, decision: folderConsentDecision({ applies, freeSeat: isFreeSeat(profile), activityId: scope.activityId, folder: scope.folder, home: scope.home, store: consentStore(context) }) };
}

/**
 * The turn's profile under the learner's folder choice. Asks once when the open folder is
 * not the personal activity's own; `none` (or closing the question, or no activity to
 * remember it for) refuses. The result is the given profile or a narrower copy — never wider.
 * Every model call from the host passes here first: the chat turn, the skills
 * (`completeSkill`) and image editing.
 */
export async function folderConsentProfile(context: vscode.ExtensionContext, profile: ResolvedProfile, opts: FolderConsentOpts): Promise<ResolvedProfile> {
  const { scope, decision } = decide(context, profile, opts);
  if (decision.kind === "skip" || !scope) return profile;
  if (decision.kind === "refuse") throw new FolderConsentRefusal(decision.message);
  let level = decision.kind === "apply" ? decision.level : undefined;
  if (decision.kind === "ask") {
    const before = JSON.stringify({ scope, decision });
    level = await ask(decision.folder);
    if (before !== JSON.stringify(decide(context, profile, opts))) throw new FolderConsentRefusal(FOLDER_CONSENT_UNDECIDED);
    if (!level) throw new FolderConsentRefusal(FOLDER_CONSENT_UNDECIDED);
    await remember(context, scope.activityId!, scope.folder, level);
  }
  if (level === "none") throw new FolderConsentRefusal(folderNoAiCopy());
  return narrowForFolder(profile, level === "full" ? "full" : "read");
}

/**
 * REQ-STUDIO-MISSING-TASK-FOLDER — the same question for a folder the learner picked to move a
 * task to, asked before the move (the window reloads into it). "own" = nothing to ask (the
 * activity's own folder, or a seat that never asks); a level = remembered or just answered;
 * undefined = the question was closed, nothing is remembered and the task does not move.
 */
export async function folderConsentForFolder(context: vscode.ExtensionContext, profile: ResolvedProfile, opts: FolderConsentOpts, folder: string): Promise<"own" | FolderConsentLevel | undefined> {
  const { scope, decision } = decide(context, profile, opts, folder);
  if (decision.kind === "skip" || !scope) return "own";
  if (decision.kind === "refuse") throw new FolderConsentRefusal(decision.message);
  if (decision.kind === "apply") return decision.level;
  const before = JSON.stringify({ scope, decision });
  const level = await ask(decision.folder);
  if (before !== JSON.stringify(decide(context, profile, opts, folder))) return undefined;
  if (level) await remember(context, scope.activityId!, scope.folder, level);
  return level;
}

/**
 * The single write question. Every host-side write into the open folder (the reply's
 * index.html, engine.js, archives, agent.md, pasted and attached images, the learning
 * wiki, image edits, preview saves) asks here first. Returns null when the write may go
 * ahead, else the one learner line to show instead. Never asks: a write follows a turn
 * that already asked, and an undecided folder is treated as not writable (fail closed).
 * A target outside the open folder is not this guard's business.
 */
export function folderWriteRefusal(context: vscode.ExtensionContext, profile: ResolvedProfile | null | undefined, opts: FolderConsentOpts, target: string): string | null {
  const { scope, decision } = decide(context, profile, opts);
  if (!scope || decision.kind === "skip") return null;
  if (!isInsideFolder(canonTarget(target), scope.folder)) return null;
  if (decision.kind === "refuse") return decision.message;
  return folderWriteAllowed(decision.kind === "apply" ? decision.level : undefined) ? null : folderReadOnlyNotice();
}

/**
 * Does the stored choice already say the AI is not used in the open folder? For an action
 * that queues folder contents for a later turn without calling the model (CGP-KNOW-R-015
 * "이 파일에 대해 묻기", the work-folder file picker): it never asks. "AI 안 씀", or a seat
 * whose choice cannot be remembered, returns the same copy the turn would refuse with;
 * undecided and the other choices return null, and the send that carries the file asks.
 */
export function folderNoAiRefusal(context: vscode.ExtensionContext, profile: ResolvedProfile | null | undefined, opts: FolderConsentOpts): string | null {
  const { scope, decision } = decide(context, profile, opts);
  if (!scope || decision.kind === "skip") return null;
  if (decision.kind === "refuse") return decision.message;
  return decision.kind === "apply" && decision.level === "none" ? folderNoAiCopy() : null;
}

/**
 * CGP-AGENT-R-004 — the open folder's consent state in one word, for scoping a task allow:
 * "skip" (no question applies), the remembered level, or "ask" / "refuse". Never asks.
 */
export function folderConsentTag(context: vscode.ExtensionContext, profile: ResolvedProfile | null | undefined, opts: FolderConsentOpts): string {
  return folderConsentState(context, profile, opts).tag;
}

/**
 * The tag plus when the remembered choice was written. The write time is in globalState, which every
 * window shares, so a change made in another window shows here as a different stamp.
 */
export function folderConsentState(context: vscode.ExtensionContext, profile: ResolvedProfile | null | undefined, opts: FolderConsentOpts): { tag: string; at: number | null } {
  const { scope, decision } = decide(context, profile, opts);
  if (!scope || decision.kind === "skip") return { tag: "skip", at: null };
  if (decision.kind !== "apply") return { tag: decision.kind, at: null };
  const at = scope.activityId ? readFolderConsentAt(consentStore(context), scope.activityId, scope.folder) : undefined;
  return { tag: decision.level, at: at ?? null };
}

/** "이 폴더의 AI 권한 바꾸기": change the remembered choice for the open folder. */
export async function changeFolderConsent(
  context: vscode.ExtensionContext,
  profile: ResolvedProfile | null,
  opts: FolderConsentOpts,
): Promise<FolderConsentLevel | undefined> {
  const scope = profile && folderConsentApplies(profile, opts.instructor === true) ? scopeFor(context, profile, opts.servedRoot) : undefined;
  if (!profile || !scope) {
    void vscode.window.showInformationMessage("지금 열린 폴더에는 따로 정할 AI 권한이 없어요. 개인 활동에서 다른 폴더를 열었을 때 고를 수 있어요.");
    return undefined;
  }
  const decision = folderConsentDecision({ applies: true, freeSeat: isFreeSeat(profile), activityId: scope.activityId, folder: scope.folder, home: scope.home, store: undefined });
  if (decision.kind === "skip") {
    void vscode.window.showInformationMessage("이 폴더는 이 활동의 작업 폴더라 AI가 활동 설정대로 일해요.");
    return undefined;
  }
  if (decision.kind === "refuse" || !scope.activityId) {
    void vscode.window.showWarningMessage(decision.kind === "refuse" ? decision.message : FOLDER_CONSENT_UNDECIDED);
    return undefined;
  }
  const current = readFolderConsent(consentStore(context), scope.activityId, scope.folder);
  const items = FOLDER_CONSENT_ORDER.map((level) => ({
    level,
    label: FOLDER_CONSENT_LABEL[level],
    ...(level === current ? { description: "지금 설정" } : {}),
  }));
  const picked = await vscode.window.showQuickPick(items, { title: FOLDER_CONSENT_COMMAND_TITLE, placeHolder: scope.folder, ignoreFocusOut: true });
  if (!picked) return undefined;
  await remember(context, scope.activityId, scope.folder, picked.level);
  return picked.level;
}
