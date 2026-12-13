// REQ-STUDIO-MAS-AI-CONSENT — the dialogs and the storage behind aiConsent.ts (Mac App Store build only).
import * as vscode from "vscode";
import {
  AI_CONSENT_AGREE, AI_CONSENT_DECLINE, AI_CONSENT_KEY, AI_CONSENT_POLICY, AI_CONSENT_POLICY_URL, AI_CONSENT_TITLE,
  aiConsentDetail, aiConsentRequired, configureAiConsent, ensureAiConsent, withdrawAiConsent,
} from "./aiConsent.ts";

const openPolicy = () => vscode.env.openExternal(vscode.Uri.parse(AI_CONSENT_POLICY_URL));

export function registerAiConsent(context: vscode.ExtensionContext): void {
  configureAiConsent({
    stored: () => context.globalState.get(AI_CONSENT_KEY),
    save: version => context.globalState.update(AI_CONSENT_KEY, version),
    ask: async () => {
      // Reading the policy is not an answer: the question comes back.
      for (;;) {
        const picked = await vscode.window.showInformationMessage(AI_CONSENT_TITLE, { modal: true, detail: aiConsentDetail() },
          { title: AI_CONSENT_AGREE }, { title: AI_CONSENT_POLICY }, { title: AI_CONSENT_DECLINE, isCloseAffordance: true });
        if (picked?.title !== AI_CONSENT_POLICY) return picked?.title === AI_CONSENT_AGREE;
        await openPolicy();
      }
    },
  });
  context.subscriptions.push({ dispose: () => configureAiConsent(undefined) });
}

const WITHDRAW = "동의 거두기";
/** 시작 화면 → AI 제공자와 동의 보기: read the list again, agree, or withdraw. */
export async function reviewAiConsent(): Promise<void> {
  if (aiConsentRequired()) { await ensureAiConsent(); return; }
  const picked = await vscode.window.showInformationMessage("AI 제공자에게 보내는 데 동의했어요", { modal: true, detail: aiConsentDetail() },
    { title: AI_CONSENT_POLICY }, { title: WITHDRAW }, { title: "닫기", isCloseAffordance: true });
  if (picked?.title === AI_CONSENT_POLICY) await openPolicy();
  if (picked?.title === WITHDRAW) {
    await withdrawAiConsent();
    void vscode.window.showInformationMessage("동의를 거뒀어요. 다시 동의할 때까지 AI에 아무것도 보내지 않아요.");
  }
}
