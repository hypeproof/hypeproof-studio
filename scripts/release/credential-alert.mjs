#!/usr/bin/env node
// Posts the release credential warning to #alerts (release-credential-expiry.yml, every day while a warning stands).
//
// The webhook address is a credential. It is read from the environment and never reaches a command line, a log or an
// error message: only Discord's own webhook addresses are accepted, a redirect is refused, the response body is
// discarded and only the status code is printed. A missing webhook or a failed post is a warning on the run, never a
// failure: the renewal issue still carries the report.
//
//   WEBHOOK=<DISCORD_WEBHOOK_ALERTS> REPORT=<lines> RUN_URL=<run> node scripts/release/credential-alert.mjs
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

const HOSTS = new Set(['discord.com', 'discordapp.com']);

/** The webhook as a URL when it is one of Discord's, else null. */
export function webhookOf(text) {
  try {
    const url = new URL(text);
    const ok = url.protocol === 'https:' && HOSTS.has(url.hostname) && url.pathname.startsWith('/api/webhooks/') &&
      !url.username && !url.password && !url.port;
    return ok ? url : null;
  } catch {
    return null;
  }
}

export function message(report, runUrl) {
  return `Studio release credentials need renewal:\n${report}\n${runUrl}`.slice(0, 1900);
}

/** {ok, note}: note is a fixed sentence or an HTTP status, never anything from the address or the response. */
export async function post({webhook, text, fetchImpl = fetch}) {
  if (!webhook) return {ok: false, note: 'DISCORD_WEBHOOK_ALERTS is not set'};
  const url = webhookOf(webhook);
  if (!url) return {ok: false, note: 'DISCORD_WEBHOOK_ALERTS is not a Discord webhook address'};
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST', redirect: 'manual', headers: {'content-type': 'application/json'},
      body: JSON.stringify({content: text, allowed_mentions: {parse: []}}), signal: AbortSignal.timeout(15000),
    });
  } catch {
    return {ok: false, note: 'the request to Discord did not complete'};
  }
  try { await res.body?.cancel(); } catch { /* the body is not needed */ }
  const status = Number(res.status) || 0;
  return {ok: status >= 200 && status < 300, note: `HTTP ${status}`};
}

async function main() {
  const r = await post({webhook: process.env.WEBHOOK, text: message(process.env.REPORT ?? '', process.env.RUN_URL ?? '')});
  if (r.ok) {
    console.log(`#alerts: posted (${r.note})`);
    return;
  }
  console.log(`::warning::#alerts post failed: ${r.note}. The run summary has the report.`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n**Warning:** the #alerts post failed (${r.note}). The report is above in this summary.\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) await main();
