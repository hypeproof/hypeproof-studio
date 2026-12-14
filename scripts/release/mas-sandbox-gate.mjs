// The only way for mas-sandbox-smoke.mjs to say that something is so.
//
// 1. A check passes only on an observation that was made and that says so. An answer "no", an error,
//    no answer in time, an empty answer and a check that was never made stop an upload.
// 2. What speaks against a check is written down here the moment it is seen, and nothing can take it
//    back: there is no function for that, and a later good look does not count against it.
// 3. What must not show (WATCHED) is watched in every start until the app has ended. Only the exit of
//    its process ends a watch, and whoever watches must hand it in. FINAL checks are looked at after the last exit.
//
// No other code can set a result, so a new check cannot read "I could not look" as "nothing is there".
// extensions/hypeproof-chat/test/mas-sandbox-gate.smoke.mjs holds each check to these rules.

// 'upload': a run without --require-clean may see the answer "no" here, but it must still have looked.
export const CHECKS = {
  ad_hoc_signature: 'always', main_process_alive: 'always', container_created: 'always', workbench: 'always', chat_webview: 'always',
  folder_needs_pick: 'always', folder_picked: 'always', free_start: 'always', consent_before_sending: 'always', names_store_edition: 'always',
  no_error_notification: 'upload', no_crash_report: 'upload', no_folder_question: 'upload', folder_remembered: 'upload',
  folder_after_relaunch: 'upload', page_after_relaunch: 'upload', no_terminal: 'upload',
};
export const STARTS = 3;
export const WATCHED = ['no_error_notification', 'no_folder_question', 'no_terminal'];
export const FINAL = ['main_process_alive', 'names_store_edition', 'no_crash_report'];

/** The result of `work`, or an error after `ms`. */
export function within(ms, work, what) {
  let timer;
  return Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(`${what}: no answer in ${ms} ms`)), ms); })])
    .finally(() => clearTimeout(timer));
}

/** `limit` shortens every time limit (for tests). */
export function createGate({limit = Infinity} = {}) {
  const ledger = new Map(Object.keys(CHECKS).map(name => [name, {made: false, saw: undefined, against: [], unknown: []}]));
  const errors = [];
  let started = 0, ended = 0;
  const of = name => { const entry = ledger.get(name); if (!entry) throw Error(`an unknown check: ${name}`); return entry; };
  const timed = (ms, work, what) => within(Math.min(ms, limit), Promise.resolve().then(work), what);
  const allEnded = () => started === STARTS && ended === STARTS;
  return {
    /** Makes one check. `read` observes; `holds` says true or false about what it saw. Gives back what it saw. */
    async check(name, read, holds, ms = 60_000) {
      const entry = of(name);
      if (entry.made) throw Error(`a check that is made twice: ${name}`);
      entry.made = true;
      try {
        if (FINAL.includes(name) && !allEnded()) entry.unknown.push('looked at before the app had ended in every start');
        const saw = entry.saw = await timed(ms, read, name);
        if (saw === undefined || saw === null) throw Error('nothing was observed');
        const held = holds(saw);
        if (held !== true && held !== false) throw Error('what was observed does not answer the question');
        if (!held) entry.against.push(saw);
      } catch (error) { entry.unknown.push(String(error?.message ?? error)); }
      return entry.saw;
    },
    /** Begins to watch one start of the app. Whoever looks writes here at once what it sees, and when it cannot see. */
    watch() {
      const start = ++started;
      let open = true;
      return {
        against(name, what) { if (!WATCHED.includes(name)) throw Error(`not a check that is watched: ${name}`); of(name).against.push(`start ${start}: ${what}`); },
        unknown(why, names = WATCHED) { for (const name of names) of(name).unknown.push(`start ${start}: ${why}`); },
        /** `exit` is what the process of the app ended with. */
        ended(exit) {
          if (!Number.isInteger(exit?.code) && typeof exit?.signal !== 'string') throw Error('only the exit of the app ends a watch');
          if (open) ended++;
          open = false;
        },
      };
    },
    /** Does one step between the checks. An error or no end in time stops the run, and the checks after it are never made. */
    step: (what, work, ms = 120_000) => timed(ms, work, what),
    stopped(error) { errors.push(String(error?.stack ?? error)); },
    report(requireClean) {
      const state = name => {
        const {made, against, unknown} = ledger.get(name);
        if (unknown.length || made && WATCHED.includes(name) && !allEnded()) return 'unknown';
        return !made ? 'not made' : against.length ? 'fail' : 'pass';
      };
      const passes = name => state(name) === 'pass' || state(name) === 'fail' && CHECKS[name] === 'upload' && requireClean === false;
      const names = Object.keys(CHECKS);
      return {
        status: !errors.length && names.every(passes) ? 'PASS' : 'FAIL',
        ...(errors.length ? {errors: [...errors]} : {}),
        starts: {begun: started, watched_until_the_exit: ended},
        checks: Object.fromEntries(names.map(name => [name, state(name)])),
        observed: Object.fromEntries([...ledger].map(([name, {saw, against, unknown}]) =>
          [name, {saw, ...(against.length ? {against: [...against]} : {}), ...(unknown.length ? {unknown: [...unknown]} : {})}])),
      };
    },
  };
}
