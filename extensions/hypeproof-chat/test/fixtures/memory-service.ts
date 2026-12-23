import { randomUUID } from 'node:crypto';
import { AccountSession, ACCOUNT_SECRET_KEY } from '../../src/accountSession.ts';
import { MemoryClient, type MemoryCommand } from '../../src/memoryClient.ts';

/** The Service's item ids are UUIDs; these are fixed synthetic ones. */
export const ID_A = '0b1f6a52-3c1e-4d7a-9a51-000000000001';
export const ID_B = '0b1f6a52-3c1e-4d7a-9a51-000000000002';
export const ID_C = '0b1f6a52-3c1e-4d7a-9a51-000000000003';
export const ID_D = '0b1f6a52-3c1e-4d7a-9a51-000000000004';
/** The kinds the Service stores; an item's kind may also be null. */
export const SERVICE_KINDS = ['intent', 'interest', 'project', 'decision', 'open_question', 'tendency_link'];
export const ITEM_PATH = '/v1/me/memory/items/';

export const memoryItem = (id = ID_A): any => ({
  id, kind: 'interest', key: 'drawing', title: '그림 취향',
  own_words: ['그림을 좋아해요', '색칠이 즐거워요'], interpretation: '시각 표현을 선호함',
  status: 'active', versions: [], tendencies: {}, corrected: false, updated_at: '2026-12-01T00:00:00Z',
});
export const serviceMemory = (state = 'on', items: any[] = [memoryItem(), memoryItem(ID_B)]): any => ({
  mode: 'personal', consent: true, consent_version: 'v1', state, items, total: items.length,
});
export function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
}
/** A fake Service that serves only the routes the real Service serves. Any other route answers 404. */
export function memoryHarness(initial = serviceMemory()) {
  const service = 'https://memory.example.test/v1';
  let now = Date.now();
  const makeBundle = (sessionId: string) => JSON.stringify({ service, sessionId,
    accessToken: randomUUID(), refreshToken: randomUUID(), expiresAt: now + 3_600_000 });
  let secret: string | undefined = makeBundle('session-a');
  const writes: unknown[] = [], reads: string[] = [];
  const calls: Array<{ method: string; path: string; body?: any }> = [];
  const listeners = new Set<(event: { key: string }) => unknown>();
  let notifications = 0, refreshes = 0;
  const notify = (key: string) => {
    notifications++;
    for (const listener of listeners) listener({ key });
  };
  const secrets = {
    get: async (key: string) => { reads.push(key); if (key !== ACCOUNT_SECRET_KEY) throw Error('Unexpected local store'); return secret; },
    store: async (key: string, value: string) => { writes.push([key, value]); secret = value; notify(key); },
    delete: async (key: string) => { writes.push([key]); secret = undefined; notify(key); },
    onDidChange: (listener: (event: { key: string }) => unknown) => {
      listeners.add(listener);
      return { dispose: () => { listeners.delete(listener); } };
    },
  };
  const world = {
    response: structuredClone(initial) as any, failMutation: 0, mutations: 0, offline: false,
    /** Answer the next N memory requests (any method) with 401. */
    unauthorized: 0,
    /** Answer the next token refresh with this Service error code instead of new tokens. */
    refreshError: undefined as undefined | string,
    beforeMutation: undefined as undefined | ((call: typeof calls[number]) => Promise<void>),
    beforeReply: undefined as undefined | ((call: typeof calls[number]) => Promise<void>),
    getBody: undefined as unknown,
  };
  const accounts = new AccountSession({ service, site: 'https://memory.example.test', label: 'Synthetic Studio',
    secrets, now: () => now, openBrowser: async () => false,
    fetch: (async (url, init = {}) => {
      if (new URL(String(url)).pathname === '/v1/auth/refresh') {
        if (!secret || init.method !== 'POST') throw Error('Unexpected refresh');
        refreshes++;
        if (world.refreshError) return new Response(JSON.stringify({ error: world.refreshError }), { status: 401 });
        return new Response(JSON.stringify({ access_token: randomUUID(), refresh_token: randomUUID(),
          session_id: JSON.parse(secret!).sessionId, expires_in: 3600 }));
      }
      const call = { method: init.method ?? 'GET', path: new URL(String(url)).pathname,
        ...(init.body === undefined ? {} : { body: JSON.parse(String(init.body)) }) };
      calls.push(call);
      if (world.offline) throw Error(memoryItem().own_words.join(' ') + memoryItem().interpretation);
      if (call.method !== 'GET') await world.beforeMutation?.(call);
      if (world.unauthorized > 0) { world.unauthorized--; return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }); }
      if (call.method !== 'GET' && ++world.mutations === world.failMutation) {
        return new Response(JSON.stringify({ error: memoryItem().interpretation }), { status: 503 });
      }
      // Capture the answer before a simulated account switch or delayed delivery.
      let body: unknown = {};
      if (call.method === 'GET' && call.path === '/v1/me/memory') body = structuredClone(world.getBody ?? world.response);
      else if (call.path === '/v1/me/memory/settings' && call.method === 'PUT') world.response.state = call.body.enabled ? 'on' : 'paused';
      else if (call.path === '/v1/me/memory' && call.method === 'DELETE') {
        world.response.items = []; world.response.total = 0;
        world.response.state = call.body?.pause ? 'paused' : 'on';
      } else if (call.path.startsWith(ITEM_PATH) && call.method === 'DELETE') {
        const id = decodeURIComponent(call.path.slice(ITEM_PATH.length));
        world.response.items = world.response.items.filter((item: { id: string }) => item.id !== id);
        world.response.total = world.response.items.length;
      } else {
        // The Service has no other memory route; a client that guesses one gets 404.
        await world.beforeReply?.(call);
        return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
      }
      await world.beforeReply?.(call);
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch,
  });
  const client = new MemoryClient(() => accounts);
  let sequence = 0;
  const command = (action: MemoryCommand['action'], binding?: string, id?: string): MemoryCommand => ({
    type: 'memoryRecall', requestId: `synthetic-memory-${++sequence}`, action, ...(binding ? { binding } : {}), ...(id === undefined ? {} : { id }),
  });
  const load = async () => {
    const message = command('load');
    return { message, reply: await client.handle(message) };
  };
  return { world, accounts, client, calls, writes, reads, command, load, secrets,
    advanceToRefresh: () => { now += 3_300_000; },
    notifications: () => notifications, refreshes: () => refreshes,
    storedSession: () => secret ? JSON.parse(secret).sessionId as string : undefined,
    switchAccount: (id?: string, emit = false) => { secret = id === undefined ? undefined : makeBundle(id); if (emit) notify(ACCOUNT_SECRET_KEY); },
  };
}
