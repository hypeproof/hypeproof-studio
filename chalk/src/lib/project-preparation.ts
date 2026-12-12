/** One owner for a browser's unresolved project-creation intent.
 * Views/tickets are snapshots, never authority. Only claim may send, under the
 * cross-tab lock; settlement keeps a revision fence instead of deleting history.
 * No credential or participant database is stored here.
 */
type Body = { request_id: string; cohort_id: string; profile_id: string; title: string; members: string[] };
type Operation = { instructor: string; body: Body };
type RecordState = { version: 2; revision: string; operation: Operation | null };
type Ticket = { revision: string; requestId: string | null };
type Context = { instructor: string; cohort: string; profiles: string[]; draft: Omit<Body, 'request_id' | 'cohort_id'> };
type Reply = { ok: boolean; status: number; data: { project?: { id?: string }; error?: unknown } | null };
type Result = { kind: 'busy' | 'fault' | 'stale' | 'cancelled' | 'scope' | 'invalid' | 'pending' | 'refused' | 'confirmed'; reply?: Reply | null };
type IO = {
  storage: () => { getItem(key: string): string | null; setItem(key: string, value: string): void };
  lock: (key: string, work: (granted: boolean) => Promise<Result>) => Promise<Result>;
  uuid: () => string;
};

export function createPreparationOwner(io: IO) {
  const key = 'chalk.project-preparation.v1';
  let state: RecordState = { version: 2, revision: '', operation: null }, fault = false;
  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  function validOperation(value: unknown): value is Operation {
    const o = value as Operation | null, b = o?.body;
    return !!o && typeof o.instructor === 'string' && !!o.instructor && !!b &&
      typeof b.request_id === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(b.request_id) &&
      typeof b.cohort_id === 'string' && !!b.cohort_id && typeof b.profile_id === 'string' && !!b.profile_id &&
      typeof b.title === 'string' && !!b.title.trim() && Array.isArray(b.members) && b.members.length >= 2 && b.members.length <= 12 &&
      b.members.every(x => typeof x === 'string' && x.length > 0 && x.length <= 100 && !/[\u0000-\u001f\u007f]/.test(x)) &&
      new Set(b.members).size === b.members.length;
  }
  const view = () => ({ revision: state.revision, pending: copy(state.operation), fault });
  function read() {
    try {
      const raw = io.storage().getItem(key);
      if (!raw) state = { version: 2, revision: '', operation: null };
      else {
        const v = JSON.parse(raw);
        // Existing unresolved v1 records retain their exact key/body on upgrade.
        if (v.version === 1 && validOperation(v)) state = { version: 2, revision: v.body.request_id, operation: { instructor: v.instructor, body: v.body } };
        else if (v.version === 2 && typeof v.revision === 'string' && !!v.revision &&
          (v.operation === null || validOperation(v.operation) && v.revision === v.operation.body.request_id)) state = v;
        else throw Error('invalid preparation record');
      }
      fault = false;
    } catch { fault = true; }
    return view();
  }
  const ticket = (): Ticket => ({ revision: state.revision, requestId: state.operation?.body.request_id ?? null });
  const matches = (t: Ticket) => t.revision === state.revision && t.requestId === (state.operation?.body.request_id ?? null);
  function write(next: RecordState) {
    try {
      const raw = JSON.stringify(next), store = io.storage();
      store.setItem(key, raw);
      if (store.getItem(key) !== raw) throw Error('preparation not retained');
      state = next; fault = false; return true;
    } catch { fault = true; return false; }
  }
  function settle(t: Ticket) {
    read();
    if (fault || !matches(t)) return false;
    // A bounded tombstone fences stale retry AND stale fresh-form submissions.
    return write({ version: 2, revision: t.revision + '.settled', operation: null });
  }
  async function claim(submitted: Ticket, prepare: () => Promise<Context | null>, send: (op: Operation) => Promise<Reply>): Promise<Result> {
    // Capture before the first await, including lock acquisition and status reads.
    const intent = copy(submitted);
    try {
      return await io.lock(key, async granted => {
        if (!granted) return { kind: 'busy' };
        read();
        if (fault) return { kind: 'fault' };
        if (!matches(intent)) return { kind: 'stale' };
        const context = await prepare();
        if (!context) return { kind: 'cancelled' };
        read();
        if (fault) return { kind: 'fault' };
        if (!matches(intent)) return { kind: 'stale' };
        const retry = state.operation !== null;
        const op = state.operation ?? { instructor: context.instructor, body: { ...copy(context.draft), cohort_id: context.cohort, request_id: io.uuid() } };
        if (!validOperation(op)) return { kind: 'invalid' };
        if (!context.instructor || op.instructor !== context.instructor || op.body.cohort_id !== context.cohort || !context.profiles.includes(op.body.profile_id)) return { kind: 'scope' };
        if (!retry && !write({ version: 2, revision: op.body.request_id, operation: copy(op) })) return { kind: 'fault' };
        const owned = ticket();
        let reply: Reply | null = null;
        try { reply = await send(copy(op)); } catch { /* An abort/timeout cannot settle an intent. */ }
        if (!reply || reply.status >= 500 || reply.ok && !reply.data?.project?.id || retry && !reply.ok) return { kind: 'pending', reply };
        if (!settle(owned)) return { kind: fault ? 'fault' : 'stale' };
        return { kind: reply.ok ? 'confirmed' : 'refused', reply };
      });
    } catch { fault = true; return { kind: 'fault' }; }
  }
  read();
  return { read, view, ticket, claim };
}

export const PROJECT_PREPARATION_SCRIPT =
  'const createPreparationOwner=((__name)=>(' + createPreparationOwner.toString() + '))((f)=>f);';
