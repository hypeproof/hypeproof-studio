// #1298 — instructor-mode state and server communication.
// Isolated from chatPanelProvider.ts so instructor logic has a single home.

import { adminBaseFrom } from "./serverBase.ts";

export type WhoamiStatus = "ok" | "rejected" | "unreachable" | null;

/**
 * #4936 — the cohorts of an accepted whoami answer. Never throws: a missing json(), a synchronous throw or a body
 * that is not JSON all mean "no cohorts", so the verdict above it is judged exactly as before.
 */
export async function readWhoamiCohorts(res: { json?: () => Promise<unknown> | unknown }): Promise<string[] | undefined> {
  try {
    return parseWhoamiCohorts(await res.json?.());
  } catch {
    return undefined;
  }
}

/** #4936 — the `cohorts` array of a whoami body: non-empty strings only; undefined when absent or empty. */
export function parseWhoamiCohorts(body: unknown): string[] | undefined {
  const raw = (body as { cohorts?: unknown } | null | undefined)?.cohorts;
  if (!Array.isArray(raw)) return undefined;
  const cohorts = raw.filter((c): c is string => typeof c === "string" && c.length > 0);
  return cohorts.length ? cohorts : undefined;
}

export class InstructorModeManager {
  // #5104 — counts reset() calls, so a check that waited across one knows the shared state is not its own any more.
  private _epoch = 0;
  private _isInstructor: boolean | null = null;
  private _isInstructorToken: string | undefined = undefined;
  // The verdict is keyed by token and admin base; the proxy URL it was judged against is kept for the contract.
  private _judgedBase: string | undefined = undefined;
  private _judgedServerUrl: string | undefined = undefined;
  private _instructorBrief: string | undefined = undefined;
  private _instructorBriefVersion: number | undefined = undefined;
  private _lastWhoamiStatus: WhoamiStatus = null;
  // #4936 — the cohorts the Service whoami answered with (its scopes' cohorts), kept with the verdict.
  private _cohorts: string[] | undefined = undefined;

  // Model choice: remembered so first-turn error can revert to prevChoice.
  private _hasPendingModelRevert = false;
  private _pendingPrevModelChoice: unknown = undefined;

  get isInstructor(): boolean | null { return this._isInstructor; }
  get brief(): string | undefined { return this._instructorBrief; }
  get verifiedServerUrl(): string | undefined { return this._isInstructor === true ? this._judgedServerUrl : undefined; }
  // "ok" = 2xx, "rejected" = 401/403, "unreachable" = network/timeout, null = not checked yet
  get lastWhoamiStatus(): WhoamiStatus { return this._lastWhoamiStatus; }
  // #4936 — the whoami cohorts of an accepted token; undefined for any other verdict.
  get cohorts(): string[] | undefined { return this._isInstructor === true ? this._cohorts : undefined; }

  // Clears cached state on token change.
  reset(): void {
    this._epoch++;
    this._isInstructor = null;
    this._isInstructorToken = undefined;
    this._judgedBase = undefined;
    this._judgedServerUrl = undefined;
    this._instructorBrief = undefined;
    this._instructorBriefVersion = undefined;
    this._lastWhoamiStatus = null;
    this._cohorts = undefined;
  }

  // Stores modelId as the active model choice; remembers prevChoice for revert.
  // No pre-flight ping: validation happens on the first turn (server or CLI).
  selectModel(
    modelId: string,
    getChoice: () => unknown,
    setChoice: (c: unknown) => Promise<void>,
  ): Promise<void> {
    this._pendingPrevModelChoice = getChoice();
    this._hasPendingModelRevert = true;
    return setChoice({ scope: 'instructor', alias: modelId });
  }

  // Clears the pending revert after a successful turn.
  onTurnSuccess(): void {
    this._hasPendingModelRevert = false;
    this._pendingPrevModelChoice = undefined;
  }

  // Reverts to prevChoice when a turn fails after selectModel was called.
  async revertModelOnTurnError(setChoice: (c: unknown) => Promise<void>): Promise<void> {
    if (!this._hasPendingModelRevert) return;
    this._hasPendingModelRevert = false;
    await setChoice(this._pendingPrevModelChoice);
    this._pendingPrevModelChoice = undefined;
  }

  // Called after checkInstructorMode on the auto-read path (postConfig/refresh, not the setInstructorToken command).
  // Returns what the caller should do based on the latest whoami result:
  //   "rejected_delete_and_show" — token was rejected; delete it and show the student start page once.
  //   "unreachable_keep"         — network failure; keep the token and do not show the start page.
  //   "ok_noop"                  — whoami succeeded; instructor mode is active; do nothing.
  handleAutoReadResult(): "rejected_delete_and_show" | "unreachable_keep" | "ok_noop" {
    if (this._lastWhoamiStatus === "rejected") return "rejected_delete_and_show";
    if (this._lastWhoamiStatus === "unreachable") return "unreachable_keep";
    return "ok_noop";
  }

  // Checks GET /admin/chalk/whoami with the current token.
  // Caches the verdict per token and per admin base, so a server address change is judged again.
  // Sets lastWhoamiStatus: "ok" (2xx), "rejected" (401/403 only), or "unreachable" (network/timeout/other).
  // Unreachable results are NOT cached: the next refresh retries so a transient failure does not
  // permanently lock out instructor mode until the app restarts.
  async checkInstructorMode(token: string | undefined, proxyUrl: string): Promise<boolean> {
    return (await this.checkWhoami(token, proxyUrl)).ok;
  }

  // #5104 — the same check, with the whoami status of THIS check. Two refreshes can overlap and share this manager:
  // a reset() by the other one empties the shared fields while this check waits for its body, so the caller takes
  // the answer from the return value, not from the fields read afterwards. #5198 — the cohort list too: it is
  // returned only with an ok verdict, and a cached verdict returns the list stored with it.
  async checkWhoami(token: string | undefined, proxyUrl: string): Promise<{ ok: boolean; status: WhoamiStatus; cohorts?: string[] }> {
    if (!token) {
      this._isInstructor = false;
      this._isInstructorToken = undefined;
      this._lastWhoamiStatus = null;
      return { ok: false, status: null };
    }
    const base = adminBaseFrom(proxyUrl);
    // A different credential or server address cannot inherit the previous verdict or brief.
    // An unreachable whoami must fail closed for the new token or address.
    if (this._isInstructorToken !== token || this._judgedBase !== base) this.reset();
    if (this._isInstructor !== null && this._isInstructorToken === token) {
      return { ok: this._isInstructor, status: this._lastWhoamiStatus, ...(this._isInstructor ? { cohorts: this._cohorts } : {}) };
    }
    // A reset() while this check waits means the shared state now belongs to someone else: do not write it back.
    const epoch = this._epoch;
    let verdict: boolean;
    let status: WhoamiStatus;
    let cohorts: string[] | undefined;
    try {
      const res = await fetch(`${base}/admin/chalk/whoami`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        verdict = true;
        status = "ok";
        this._isInstructor = true;
        this._lastWhoamiStatus = "ok";
        // The verdict is set first; the body is read once, after it, by a helper that never throws.
        cohorts = await readWhoamiCohorts(res);
      } else if (res.status === 401 || res.status === 403) {
        verdict = false;
        status = "rejected";
        this._isInstructor = false;
        this._lastWhoamiStatus = "rejected";
      } else {
        // 500, 429, 404, etc. — treat as unreachable; keep token, do not cache
        this._lastWhoamiStatus = "unreachable";
        return { ok: this._isInstructor === true, status: "unreachable", ...(this._isInstructor === true ? { cohorts: this._cohorts } : {}) };
      }
    } catch {
      // network/timeout failure — keep token, do not cache
      this._lastWhoamiStatus = "unreachable";
      return { ok: this._isInstructor === true, status: "unreachable", ...(this._isInstructor === true ? { cohorts: this._cohorts } : {}) };
    }
    if (epoch !== this._epoch) return { ok: verdict, status, ...(verdict ? { cohorts } : {}) };
    this._cohorts = cohorts;
    this._isInstructorToken = token;
    this._judgedBase = base;
    this._judgedServerUrl = proxyUrl;
    return { ok: verdict, status, ...(verdict ? { cohorts } : {}) };
  }

  // Fetches GET /admin/chalk/instructor-brief once per session.
  // Caches by version: if the server returns up_to_date:true the cached text is reused.
  // Falls back to undefined on network error (instructor chat still works, just no system prompt).
  async fetchInstructorBrief(token: string, proxyUrl: string): Promise<string | undefined> {
    const base = adminBaseFrom(proxyUrl);
    const versionParam = this._instructorBriefVersion !== undefined
      ? `?version=${this._instructorBriefVersion}` : '';
    try {
      const res = await fetch(`${base}/admin/chalk/instructor-brief${versionParam}`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return this._instructorBrief;
      const body = await res.json() as { id: string; version: number; text?: string | null; up_to_date?: boolean };
      if (body.up_to_date) return this._instructorBrief;
      this._instructorBriefVersion = body.version;
      this._instructorBrief = body.text ?? undefined;
    } catch {
      // network failure — reuse cached value
    }
    return this._instructorBrief;
  }
}
