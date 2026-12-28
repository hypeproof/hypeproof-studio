import { expect, type FrameLocator, type Locator } from '@playwright/test';

// Personal chat (#1760/#1763, REQ-STUDIO-CHAT-POLISH) keeps its secondary actions in the
// `대화 메뉴` and the model under 대화 설정 > 응답 고급 설정. A chat without that menu
// (classroom layout) keeps them inline; a class seat folds model, thinking depth and usage into
// one closed row above the input (#5292). Call these after the chat has rendered.
type Chat = FrameLocator | Locator;

const menuToggle = (chat: Chat) => chat.getByRole('button', { name: '대화 메뉴', exact: true });

export async function chatMenuAction(chat: Chat, name: string) {
  if (await menuToggle(chat).count()) {
    await menuToggle(chat).click();
    await chat.getByRole('menuitem', { name, exact: true }).click();
  } else {
    await chat.getByRole('button', { name, exact: true }).click();
  }
}

// When the Service routes the model itself (service#297: one 자동 choice), the menu is disabled
// and there is nothing to pick; the turn runs on whatever the Service routes it to.
export async function selectModel(select: Locator, alias: string) {
  await expect(select).toBeVisible();
  if (await select.isDisabled()) return;
  // The menu keeps one entry per served model. Since the Service made Haiku 5.5 the default
  // (service#388), `hypeproof-fast` resolves to the same model as the default entry and is no
  // longer listed, so there is nothing to pick: the turn already runs on that model.
  const offered = await select.locator('option').evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value));
  if (!offered.includes(alias)) return;
  await select.selectOption(alias);
}

// Do what a learner does: press the closed settings row, change something, press it again. A seat
// without that row, or with the row already open (the App opens it when it needs an answer), is left as it is.
async function withInlineSettings<T>(chat: Chat, change: () => Promise<T>): Promise<T> {
  const row = chat.locator('details.hps-conversation-settings');
  if (!(await row.count()) || (await row.getAttribute('open')) !== null) return change();
  await row.locator(':scope > summary').click();
  await expect(row).toHaveAttribute('open');
  const result = await change();
  await row.locator(':scope > summary').click();
  await expect(row).not.toHaveAttribute('open');
  return result;
}

/** Open the model list where this seat keeps it, use it, and put the screen back as it was. */
export async function withModelList<T>(chat: Chat, use: (select: Locator) => Promise<T>): Promise<T> {
  if (!(await menuToggle(chat).count())) return withInlineSettings(chat, () => use(chat.getByRole('combobox', { name: '대화 모델' })));
  await chatMenuAction(chat, '설정');
  const dialog = chat.getByRole('dialog', { name: '대화 설정', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByText('응답 고급 설정', { exact: true }).click();
  const result = await use(dialog.getByRole('combobox', { name: '대화 모델' }));
  await chat.getByRole('button', { name: '대화 설정 닫기', exact: true }).click();
  await expect(dialog).toBeHidden();
  return result;
}

export async function chooseChatModel(chat: Chat, alias: string) {
  await withModelList(chat, (select) => selectModel(select, alias));
}

/** A trial seat asks once, before its first turn, what the AI may do in a folder outside its served
 *  home (#2065, #2656). The synthetic learner allows everything. A classroom seat never asks. */
export async function allowTrialFolder(chat: Chat) {
  if (process.env.HPS_NATIVE_MANAGED !== '1') return;
  const consent = chat.locator('dialog.hps-folder-consent');
  await expect(consent).toBeVisible({ timeout: 20_000 });
  await consent.locator('[data-folder-full]').click();
  await expect(consent).toHaveCount(0);
}
