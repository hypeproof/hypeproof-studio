// A command approval prompt.
import { task, userMessage, visualConfig } from '../lib/visual-states-base.mjs';

const tasks = [task('t1', '자기소개 페이지 만들기', 1, 1)];
const command = 'npm run build';

export default {
  messages: [
    { type: 'config', config: visualConfig({ tasks, activeTaskId: 't1' }) },
    { type: 'history', messages: [userMessage('u1', '페이지를 완성해서 확인해 주세요.', 2)] },
    { type: 'commandApprovalPrompt', prompt: { id: 'cmd-1', purpose: 'shell', command, destructive: false, rememberAllowed: true } },
  ],
  expect: command,
};
