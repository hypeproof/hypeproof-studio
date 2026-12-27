// An open reply with a running tool group.
import { NOW, assistantMessage, task, userMessage, visualConfig } from '../lib/visual-states-base.mjs';

const tasks = [task('t1', '자기소개 페이지 만들기', 3, 1)];
const streamId = 's1';

export default {
  messages: [
    { type: 'config', config: visualConfig({ tasks, activeTaskId: 't1' }) },
    {
      type: 'history',
      messages: [
        userMessage('u1', '자기소개 페이지를 만들고 싶어요.', 8),
        assistantMessage('a1', '좋아요! 먼저 파일을 살펴볼게요.', 7),
        userMessage('u2', '버튼 색을 바꿔 주세요.', 1),
      ],
    },
    { type: 'streamStart', streamId, messageId: 'a2', userMessageId: 'u2' },
    { type: 'toolLog', streamId, id: 'tool-1', icon: '📄', label: 'Read(index.html)', state: 'done', at: NOW - 6000, kind: 'tool' },
    { type: 'toolLog', streamId, id: 'tool-2', icon: '✏️', label: 'Edit(styles.css)', state: 'running', at: NOW - 2000, since: NOW - 2000, kind: 'tool' },
    { type: 'streamChunk', streamId, delta: '버튼 색을 바꾸고 있어요. 잠시만 기다려 주세요' },
  ],
  expect: '버튼 색을 바꾸고 있어요',
};
