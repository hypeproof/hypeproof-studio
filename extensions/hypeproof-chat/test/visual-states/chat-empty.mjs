// A task with no messages.
import { task, visualConfig } from '../lib/visual-states-base.mjs';

const tasks = [task('t1', '새 작업', 0, 1)];

export default {
  messages: [
    { type: 'config', config: visualConfig({ tasks, activeTaskId: 't1' }) },
    { type: 'history', messages: [] },
  ],
  expect: null,
};
