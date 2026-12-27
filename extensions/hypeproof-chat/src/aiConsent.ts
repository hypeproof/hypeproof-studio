/**
 * REQ-STUDIO-MAS-AI-CONSENT — App Store Guideline 5.1.2(i): before a person's text, picture or voice
 * recording goes to an AI provider, the Mac App Store build names the providers and asks. Pure: no VS Code API.
 *
 * Two layers, both no-ops on `direct`:
 *   `ensureAiConsent()`  an action the person took asks here first, so a refusal can keep what they typed.
 *   `assertAiConsent()`  the last door, in the function that sends. It never asks; it refuses.
 * `test/mas-ai-consent.smoke.mjs` scans the source for AI routes and fails when one has no last door.
 */
import { masDistribution } from "./distribution.ts";

/** Change this when a provider, or what it receives, changes: everyone is asked again. */
export const AI_CONSENT_VERSION = "2026-12-11";
/** globalState: this Mac's answer. Cleared with the account (sign-out, deletion), like the sign-in itself. */
export const AI_CONSENT_KEY = "hps.aiProviderConsentVersion";
export const AI_CONSENT_POLICY_URL = "https://hypeproof-ai.xyz/privacy-policy#ai-providers";

/** The published privacy policy's list for Studio on a computer. Say only what that page says. */
export const AI_PROVIDERS: ReadonlyArray<{ name: string; use: string }> = [
  { name: "Anthropic (Claude)", use: "AI 답변을 만들 때 항상 써요." },
  { name: "TypeSafe (Jev)", use: "어떤 모델과 질문을 쓸지 고를 때 최근 메시지 일부를, 문제 신고를 분류할 때 신고 설명을 봐요." },
  { name: "OpenAI", use: "일부 답변 모델, 음성 받아쓰기, 이미지 편집을 쓸 때 보낸 글·음성·이미지를 받아요." },
  { name: "Google (Gemini), Z.ai (GLM)", use: "여러 모델을 비교하는 연습에서 직접 골랐을 때만 받아요." },
];

export const AI_CONSENT_TITLE = "AI에 보내기 전에 확인해 주세요";
export const AI_CONSENT_AGREE = "동의하고 보내기";
export const AI_CONSENT_DECLINE = "보내지 않기";
export const AI_CONSENT_POLICY = "개인정보처리방침 보기";
export const AI_CONSENT_REFUSED = "AI에 보내는 데 동의하지 않아 보내지 않았어요. 쓴 글은 그대로 있어요. 다시 보내면 동의 내용을 볼 수 있어요.";
/** The last door's sentence, for a path that could not ask first. */
export const AI_CONSENT_MISSING = "AI에 보내는 데 아직 동의하지 않아 보내지 않았어요. 채팅에서 글을 보내면 동의 내용을 볼 수 있어요.";

const providerLines = () => AI_PROVIDERS.map(p => `• ${p.name}: ${p.use}`).join("\n");
export function aiConsentDetail(): string {
  return [
    "보낸 글과 답에 필요한 최근 대화, 붙인 파일과 이미지, 받아쓰기 음성을 HypeProof 서버를 거쳐 아래 AI 제공자에게 보내요. 제공자는 답을 만드는 데만 써요.",
    "", providerLines(), "",
    "동의하지 않으면 위 내용을 보내지 않고, AI 답변은 받을 수 없어요. 문제 신고는 보낼 때마다 따로 물어봐요. 시작 화면의 ‘AI 제공자와 동의 보기’에서 다시 보거나 동의를 거둘 수 있어요.",
  ].join("\n");
}

export function aiConsentGranted(stored: unknown): boolean { return stored === AI_CONSENT_VERSION; }

/** The host's storage and dialog. Absent until activation, and then a Mac App Store build sends nothing. */
export interface AiConsentPort {
  stored(): unknown;
  save(version: string | undefined): PromiseLike<void>;
  /** True only when the person pressed the agree button. */
  ask(): Promise<boolean>;
}
let port: AiConsentPort | undefined;
let asking: Promise<boolean> | undefined;
/**
 * False from the moment a save starts until it is stored. VS Code's Memento shows a new value before it is stored and
 * keeps showing it when the save fails, so a readable value alone is not an answer. The newest save decides.
 */
let stored = true;
let saves = 0;
async function save(version: string | undefined): Promise<void> {
  const mine = ++saves;
  stored = false;
  await port?.save(version);
  if (mine === saves) stored = true;
}
export function configureAiConsent(next: AiConsentPort | undefined): void { port = next; asking = undefined; saves++; stored = true; }

/** True when this build has to ask and has no current answer that was stored. Always false on `direct`. */
export function aiConsentRequired(): boolean {
  return masDistribution() && (!stored || !aiConsentGranted(port?.stored()));
}

/** Asks once for every caller that is waiting. A failed dialog or a failed save is a refusal. */
export async function ensureAiConsent(): Promise<boolean> {
  if (!aiConsentRequired()) return true;
  const current = port;
  if (!current) return false;
  asking ??= (async () => {
    try {
      if (await current.ask()) { await save(AI_CONSENT_VERSION); return !aiConsentRequired(); }
    } catch { /* a refusal */ }
    // Take an answer that was not stored out of the Memento too: a later save of any other setting would store it.
    if (!stored) await withdrawAiConsent();
    return false;
  })();
  const mine = asking;
  try { return await mine; } finally { if (asking === mine) asking = undefined; }
}

export class AiConsentError extends Error {
  constructor() { super(AI_CONSENT_MISSING); this.name = "AiConsentError"; }
}
/** The last door. Call it in the function that sends, before the request is built. */
export function assertAiConsent(): void { if (aiConsentRequired()) throw new AiConsentError(); }

/** Nothing is sent from here on, also when the save fails. False: the earlier answer may come back at the next start. */
export async function withdrawAiConsent(): Promise<boolean> {
  try { await save(undefined); return true; } catch { return false; }
}
