// A question card after a pick: the first choice is selected.
import { task, userMessage, visualConfig } from '../lib/visual-states-base.mjs';

const tasks = [task('t1', '메일 자동화', 1, 2)];
const title = '자료는 어떤 방식으로 받고 싶으세요?';

export default {
  messages: [
    { type: 'config', config: visualConfig({ tasks, activeTaskId: 't1', automations: true }) },
    { type: 'history', messages: [userMessage('u1', '매주 자료 요청 메일을 보내고 싶어요.', 3)] },
    {
      type: 'automationQuestion',
      question: {
        id: 'q1',
        kind: 'choice',
        title,
        choices: [{ id: 'reply', label: '메일 답장으로 받기' }, { id: 'form', label: '설문 링크로 받기' }, { id: 'sheet', label: '공유 시트에 직접 적기' }],
        allowFreeText: true,
        private: false,
      },
    },
  ],
  async after(page) { await page.locator('input[type=radio]').first().check(); },
  expect: title,
};
