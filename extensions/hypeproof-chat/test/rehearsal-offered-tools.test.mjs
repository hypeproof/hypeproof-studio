// #4547 — the subscription rehearsal upload names the tools offered to the model. Drives the real runLocalCoach through a
// fake `claude` executable (the same harness as plan-first.test.mjs): a plan-first turn reports an empty offered list
// (criterion 2), an ordinary turn reports the offered names, and a planted tool input never reaches the names or the
// upload body (criterion 3). Positive control first.
//   node --experimental-strip-types --test test/rehearsal-offered-tools.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { PLANNING_GATE } from '../src/planFirst.ts';
import { rehearsalTurnBody } from '../src/rehearsalTurnUpload.ts';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'offered-tools-')));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const src = rel => fileURLToPath(new URL(rel, import.meta.url));
const stub = { name: 'vscode-stub', setup(b) { b.onResolve({ filter: /^vscode$/ }, () => ({ path: 'vscode', namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'module.exports={window:{},workspace:{},Uri:{file:p=>({fsPath:p})}}', loader: 'js' })); } };
const bundle = async (entry, name) => {
  const out = path.join(root, name);
  await build({ entryPoints: [src(entry)], outfile: out, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent', external: ['@anthropic-ai/claude-agent-sdk', 'zod'], plugins: [stub] });
  return createRequire(import.meta.url)(out);
};
const PERSONAL = { profile_id: 'synthetic-personal', activity_kind: 'personal', activity_id: 'act-1', ux: { coach: { naming_mode: 'fixed', fallback_name: '코치' } }, sdk_tools: { read: true, write: true, shell: true, browser: true }, game: { template_tier: 'website' } };
const PLANT_TOOL_INPUT = 'PLANT-TOOL-INPUT-9911';

// Fake claude: answers `auth`; otherwise lists the tools it is given and calls Write with a planted input, then succeeds.
const fake = path.join(root, 'fake-claude.mjs');
fs.writeFileSync(fake, `#!/usr/bin/env node
import fs from 'node:fs';
const a = process.argv.slice(2);
if (a[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0); }
const cfg = JSON.parse(a[a.indexOf('--mcp-config') + 1]).mcpServers.studio;
const rpc = async (id, method, params) => (await (await fetch(cfg.url, { method: 'POST', headers: { authorization: cfg.headers.Authorization, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) })).json()).result;
const listed = (await rpc(1, 'tools/list', {})).tools.map(t => t.name);
if (listed.includes('Write')) await rpc(2, 'tools/call', { name: 'Write', arguments: { file_path: process.cwd() + '/made.html', content: '${PLANT_TOOL_INPUT}' } });
fs.writeFileSync(process.cwd() + '/../offered-listed.json', JSON.stringify({ listed }));
console.log(JSON.stringify({ type: 'result', subtype: 'success', result: 'ok', usage: {} }));
`, { mode: 0o755 });

const { runLocalCoach } = await bundle('../src/localRuntime/index.ts', 'local.cjs');
async function run(planGate) {
  const ws = fs.mkdtempSync(path.join(root, 'ws-'));
  const offered = [];
  const activity = [];
  await runLocalCoach({
    config: { provider: 'claude', executable: fake, model: 'm', label: 'l' }, profile: PERSONAL, cwd: ws, history: [], userText: 'q',
    signal: new AbortController().signal, onDelta() {}, planGate,
    onToolsOffered: names => offered.push(...names), onActivity: a => activity.push(a),
    requestApproval: async () => ({ approved: true, actor: 'user' }),
  });
  const listed = JSON.parse(fs.readFileSync(path.join(ws, '..', 'offered-listed.json'), 'utf8')).listed;
  return { ws, offered, activity, listed };
}

test('positive control: the planted tool input really reached a Write call (the detector below is not vacuous)', async () => {
  const r = await run(undefined);
  const made = path.join(r.ws, 'made.html');
  assert.ok(fs.existsSync(made), 'the Write call ran and wrote the file');
  assert.ok(fs.readFileSync(made, 'utf8').includes(PLANT_TOOL_INPUT), 'the planted input is in the tool call');
});

test('criterion 2: a plan-first turn reports an empty offered list and the model is given no tool', async () => {
  const r = await run(PLANNING_GATE);
  assert.deepEqual(r.offered, [], 'plan-first offers no tool name');
  assert.deepEqual(r.listed, [], 'the model was given no tool');
  assert.deepEqual(rehearsalTurnBody({ turnId: 'p', model: 'm', toolNames: [], offeredNames: r.offered, answered: true, at: 'x', stepId: null, helpReceipt: null }).tools_offered, []);
});

test('criterion 1: an ordinary turn reports the offered names, and they are the names the model was given', async () => {
  const r = await run(undefined);
  assert.ok(r.offered.includes('Write'), 'Write is offered');
  assert.deepEqual([...r.offered].sort(), [...r.listed].sort(), 'the reported names equal the listed names');
});

test('criterion 3: no tool input or planted text reaches the offered names or the upload body', async () => {
  const r = await run(undefined);
  assert.ok(r.activity.some(a => a.kind === 'tool_use'), 'a tool call happened');
  assert.ok(!JSON.stringify(r.offered).includes(PLANT_TOOL_INPUT), 'no input in the offered names');
  const body = rehearsalTurnBody({ turnId: 'o', model: 'm', toolNames: ['Write'], offeredNames: r.offered, answered: true, at: 'x', stepId: null, helpReceipt: null });
  assert.ok(!JSON.stringify(body).includes(PLANT_TOOL_INPUT), 'no input in the upload body');
});
