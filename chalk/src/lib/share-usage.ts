// Web Chalk share usage count: one server-log line per successful student share send and per successful instructor
// share detail open. The line holds only the event name, kind, UTC day and class (cohort) id — never a name, a student
// identifier, a share id or any content. The instructor guidance on /start tells where to read it.

import { unb64u } from "./connect.ts";

export type ShareUsageKind = "sent" | "opened";

const SEND = /^\/v1\/classroom\/shares$/;
const DETAIL = /^\/admin\/cohorts\/([^/]+)\/classroom\/shares\/[^/]+$/;
const CLASS_ID = /^[A-Za-z0-9._:-]{1,80}$/;

const safeClass = (v: unknown): string => (typeof v === "string" && CLASS_ID.test(v) ? v : "unknown");

/** The usage kind a request would count as, and the class named in its path (detail opens only). */
export function shareUsageKind(pathname: string, method: string): { kind: ShareUsageKind; cohort: string | null } | null {
  if (method === "POST" && SEND.test(pathname)) return { kind: "sent", cohort: null };
  const m = method === "GET" ? DETAIL.exec(pathname) : null;
  if (m) {
    let cohort = m[1]!;
    try { cohort = decodeURIComponent(cohort); } catch { /* keep the raw segment */ }
    return { kind: "opened", cohort };
  }
  return null;
}

async function jsonClass(source: Response): Promise<string | null> {
  try {
    const v = (await source.clone().json()) as { cohort_id?: unknown } | null;
    return typeof v?.cohort_id === "string" ? v.cohort_id : null;
  } catch { return null; }
}

// The class claim (`c`) of the student token the Service just accepted. Only `c` is read: never the student (`u`).
function tokenClass(authorization: string): string | null {
  try {
    const token = authorization.replace(/^Bearer\s+/i, "").trim();
    const p = JSON.parse(new TextDecoder().decode(unb64u(token.split(".")[0]!))) as { c?: unknown } | null;
    return typeof p?.c === "string" && CLASS_ID.test(p.c) ? p.c : null;
  } catch { return null; }
}

/** Writes the log line for one successful share request. Never throws: counting must not change the response. */
export async function recordShareUsage(kind: ShareUsageKind, pathCohort: string | null, upstream: Response, authorization = ""): Promise<void> {
  try {
    // A send names no class in its path: the Service's success body does (cohort_id); when the body leaves it out, the
    // class of the student token the Service accepted for that send does. Only with neither does the count say "unknown".
    const body = pathCohort ?? (await jsonClass(upstream));
    const cohort = safeClass(body !== null && CLASS_ID.test(body) ? body : (tokenClass(authorization) ?? body));
    console.log(JSON.stringify({ event: "chalk_share_usage", kind, day: new Date(Date.now()).toISOString().slice(0, 10), cohort }));
  } catch { /* the count is best-effort */ }
}
