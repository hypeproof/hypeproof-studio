// Shared pieces of the visual-state fixtures (test/visual-states/). Synthetic data only.
import { chatConfig } from '../sx-screen-fixtures.mjs';

/** The fixed clock every state is drawn at: 2026-12-01 03:00:00 UTC. */
export const NOW = Date.UTC(2026, 11, 1, 3, 0, 0);
export const ACTIVITY_ID = 'activity-visual';

export const task = (id, title, messageCount, minutesAgo) =>
  ({ id, title, createdAt: NOW - (minutesAgo + 60) * 60_000, updatedAt: NOW - minutesAgo * 60_000, messageCount });

/** A personal-activity config with a task list; `automations` turns the automation question card on. */
export function visualConfig({ tasks, activeTaskId, automations = false }) {
  const base = chatConfig(3);
  return chatConfig(3, {
    activity: { ...base.activity, id: ACTIVITY_ID, name: '내 작업', kind: 'personal' },
    profile: { ...base.profile, lesson: null, ...(automations ? { automations: { enabled: true, provider: 'gmail' } } : {}) },
    taskWorkspace: { scope: 'visual', revision: 1, activeTaskId, tasks, sourceSelection: null },
  });
}

export const userMessage = (id, content, minutesAgo) => ({ id, role: 'user', content, createdAt: NOW - minutesAgo * 60_000 });
export const assistantMessage = (id, content, minutesAgo) => ({ id, role: 'assistant', content, createdAt: NOW - minutesAgo * 60_000 });
