// Six tasks, one running (the open one has a reply in flight).
import { NOW, task, userMessage, visualConfig } from '../lib/visual-states-base.mjs';

const tasks = [
  task('t1', '자기소개 페이지 만들기', 3, 1),
  task('t2', '메일 자동화', 8, 30),
  task('t3', '발표 자료 정리', 12, 90),
  task('t4', '엑셀 표 정리하기', 5, 300),
  task('t5', '여행 계획 세우기', 14, 1500),
  task('t6', '독서 기록 앱', 2, 4000),
];
const streamId = 's1';

export default {
  messages: [
    { type: 'config', config: visualConfig({ tasks, activeTaskId: 't1' }) },
    { type: 'history', messages: [userMessage('u1', '버튼 색을 바꿔 주세요.', 1)] },
    { type: 'streamStart', streamId, messageId: 'a1', userMessageId: 'u1' },
    { type: 'toolLog', streamId, id: 'tool-1', icon: '✏️', label: 'Edit(styles.css)', state: 'running', at: NOW - 2000, since: NOW - 2000, kind: 'tool' },
  ],
  async after(page) {
    if (page.viewportSize().width <= 700) await page.locator('.tw-rail-toggle').click();
  },
  expect: '독서 기록 앱',
};
