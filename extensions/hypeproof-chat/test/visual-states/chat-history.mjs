// Several replies, each with its action row.
import { assistantMessage, task, userMessage, visualConfig } from '../lib/visual-states-base.mjs';

const tasks = [task('t1', '자기소개 페이지 만들기', 6, 5)];

export default {
  messages: [
    { type: 'config', config: visualConfig({ tasks, activeTaskId: 't1' }) },
    {
      type: 'history',
      messages: [
        userMessage('u1', '자기소개 페이지를 만들고 싶어요.', 40),
        assistantMessage('a1', '좋아요! 먼저 페이지에 넣을 내용을 정해 볼게요.\n\n- 이름과 한 줄 소개\n- 좋아하는 것 세 가지\n- 연락 방법', 39),
        userMessage('u2', '이름과 좋아하는 것만 넣을래요.', 30),
        assistantMessage('a2', '알겠어요. 제목과 목록이 있는 간단한 `index.html`로 시작해요.', 29),
        userMessage('u3', '배경색도 바꿀 수 있어요?', 10),
        assistantMessage('a3', '물론이에요. 배경색은 `styles.css`의 `background` 값을 바꾸면 돼요.', 9),
      ],
    },
  ],
  expect: '배경색은',
};
