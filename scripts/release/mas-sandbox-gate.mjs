// The only way for mas-sandbox-smoke.mjs to say that something is so.
//
// A check passes only on an observation that was made and that says so. Everything else stops an
// upload: an answer "no", an error, no answer in time, an empty answer, and a check that was never
// made. No other code can set a result, so a new check cannot read "I could not look" as "nothing is
// there". extensions/hypeproof-chat/test/mas-sandbox-gate.smoke.mjs puts each of these into each check.

// 'upload': a run without --require-clean may see the answer "no" here, but it must still have looked.
export const CHECKS = {
  ad_hoc_signature: 'always', main_process_alive: 'always', container_created: 'always', workbench: 'always', chat_webview: 'always',
  folder_needs_pick: 'always', folder_picked: 'always', free_start: 'always', consent_before_sending: 'always', names_store_edition: 'always',
  no_error_notification: 'upload', no_crash_report: 'upload', no_folder_question: 'upload', folder_remembered: 'upload',
  folder_after_relaunch: 'upload', page_after_relaunch: 'upload', no_terminal: 'upload',
};

/** The result of `work`, or an error after `ms`. */
export function within(ms, work, what) {
  let timer;
  return Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(`${what}: no answer in ${ms} ms`)), ms); })])
    .finally(() => clearTimeout(timer));
}

/** `limit` shortens every time limit (for tests). */
export function createGate({limit = Infinity} = {}) {
  const results = new Map();
  let failure;
  const timed = (ms, work, what) => within(Math.min(ms, limit), Promise.resolve().then(work), what);
  return {
    /** Makes one check. `read` observes; `holds` says true or false about what it saw. Gives back what it saw. */
    async check(name, read, holds, ms = 60_000) {
      if (!Object.hasOwn(CHECKS, name) || results.has(name)) throw Error(`an unknown check, or one that is made twice: ${name}`);
      let result;
      try {
        const saw = await timed(ms, read, name);
        if (saw === undefined || saw === null) throw Error('nothing was observed');
        const held = holds(saw);
        if (held !== true && held !== false) throw Error('what was observed does not answer the question');
        result = {state: held ? 'pass' : 'fail', saw};
      } catch (error) { result = {state: 'unknown', why: String(error?.message ?? error)}; }
      results.set(name, result);
      return result.saw;
    },
    /** Does one step between the checks. An error or no end in time stops the run, and the checks after it are never made. */
    step: (what, work, ms = 120_000) => timed(ms, work, what),
    stopped(error) { failure ??= String(error?.stack ?? error); },
    report(requireClean) {
      const state = name => results.get(name)?.state ?? 'not made';
      const passes = name => state(name) === 'pass' || state(name) === 'fail' && CHECKS[name] === 'upload' && requireClean === false;
      const names = Object.keys(CHECKS);
      return {
        status: failure === undefined && names.every(passes) ? 'PASS' : 'FAIL',
        ...(failure === undefined ? {} : {error: failure}),
        checks: Object.fromEntries(names.map(name => [name, state(name)])),
        observed: Object.fromEntries([...results].map(([name, {saw, why}]) => [name, why === undefined ? saw : `unknown: ${why}`])),
      };
    },
  };
}
