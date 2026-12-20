// Exercises the real send → SDK activity → file capture → persistence → observation handlers.
// Only the runtime, Service HTTP boundary and VS Code platform are scripted; no observation method is replaced.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import vm from 'node:vm';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const extension = fileURLToPath(new URL('..', import.meta.url));
export const context = {format:'hps-observation/1',scope:'synthetic-a',session:'session-a',program:'m2026.09.08-1'};
const copy = value => JSON.parse(JSON.stringify(value));
const bundle = await build({
  stdin: { contents: "export {ChatPanelProvider} from './src/chatPanelProvider'; export { FOLDER_CONSENT_KEY } from './src/folderConsent'; export { setOutboundPresenter } from './src/outboundConsentHost'; export { OBSERVATION_ASSETS } from './src/nativeObservationContract';", resolveDir: extension, loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'silent',
  plugins: [{ name: 'scripted-runtime', setup(b) {
    const swap = { './proxyClient': 'proxy', './activityConnections': 'connections', './sdkCoach': 'sdk' };
    b.onResolve({ filter: /^\.\/(proxyClient|activityConnections|sdkCoach)$/ }, args => args.importer.endsWith('/chatPanelProvider.ts') ? { path: swap[args.path], namespace: 'runtime' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'runtime' }, args => ({ loader: 'ts', resolveDir: extension, contents: args.path === 'proxy'
      ? `export * from ${JSON.stringify(path.join(extension, 'src/proxyClient.ts'))}; export const proxyChat=(a)=>globalThis.runtime.proxy(a); export const verifyActivity=async()=>{};`
      : args.path === 'sdk'
      ? `export * from ${JSON.stringify(path.join(extension, 'src/sdkCoach.ts'))}; export const runSdkCoach=(a)=>globalThis.runtime.sdk(a);`
      : `export * from ${JSON.stringify(path.join(extension, 'src/activityConnections.ts'))}; export const activityConnections=()=>globalThis.runtime.connections;` }));
  } }],
});

export function observationHost(top, {root = fs.mkdtempSync(path.join(top, 'turn-')), saved = []} = {}) {
  const posts = [], requests = [], confirmations = [], state = new Map(saved), global = new Map(), history = [], spooled = [];
  const profile = {profile_id:'synthetic-rehearsal',activity_kind:'classroom',activity_id:'act-1',
    observation:{format:context.format,scope:context.scope},rehearsal:{path:'server',id:'synthetic-rehearsal'},
    ux:{coach:{naming_mode:'fixed',fallback_name:'코치'}}};
  const connections = {scope:'a1',current:{service:'https://observation.invalid/v1',serverId:'srv',kind:'classroom'},token:async()=> 'synthetic-token',acquire:()=>()=>{}};
  let files = [], mode = 'success', calls = 0, waiting;
  const runtime = {connections, sdk: async a => {
    calls++;
    for (const [i, file] of files.entries()) {
      const id = `tool-${calls}-${i}`, absolute = path.join(root, file.name);
      a.onActivity({kind:'tool_use',id,name:file.tool ?? 'Write',input:{file_path:absolute}});
      fs.mkdirSync(path.dirname(absolute), {recursive:true});
      fs.writeFileSync(absolute, file.content);
      a.onActivity({kind:'tool_result',id,isError:false});
    }
    a.onDelta('파일을 만들었어요.');
    return {};
  }};
  async function service(url, init = {}) {
    if (String(url).endsWith('/observations/context')) return Response.json(context);
    assert.ok(String(url).endsWith('/observations/assess'), `unexpected request: ${url}`);
    const body = JSON.parse(init.body);
    requests.push(body);
    assert.doesNotMatch(init.body, /SECRET_MARK|file_record|사본에서 제외/);
    if (mode === 'error') throw new Error('network_error');
    if (mode === 'pending') return new Promise((resolve, reject) => {
      waiting = true;
      if (init.signal.aborted) reject(new Error('aborted'));
      else init.signal.addEventListener('abort', () => reject(new Error('aborted')), {once:true});
    });
    // Cite both the person's request and the captured artifact from the actual input.
    // Artifact-only findings must still fail the real host's human-evidence validation.
    const artifact = body.events.find(e => e.kind === 'artifact' && e.text.startsWith('b.ts\n'));
    assert.ok(artifact, 'the assessment must receive b.ts');
    const user = body.events.find(e => e.kind === 'user' && e.text === '파일을 만들어 줘');
    assert.ok(user, 'the assessment must receive the actual user request');
    const findings = OBSERVATION_ASSETS.map((asset, i) => ({asset,status:i===1?'observed':'unobserved',
      interpretation:i===1?'b.ts에서 작업 결과를 확인했어요.':'근거 부족',
      evidence:i===1?[
        ...(mode === 'artifact-only' ? [] : [{event_id:user.id,quote:user.text}]),
        {event_id:artifact.id,quote:'b.ts\nconst b = 1;'},
      ]:[],
      assistance:i===1?'assisted':'unknown',next:'다음 작업에서 확인'}));
    return Response.json({findings});
  }
  const spool = new Proxy({}, { get: (_, name) => (...args) => { spooled.push({ name: String(name), args: JSON.stringify(args) }); return undefined; } });
  const vscode = {
    env: { appName: 'HypeProof Studio' },
    workspace: { createFileSystemWatcher: () => ({ onDidCreate: () => ({ dispose() {} }), onDidDelete: () => ({ dispose() {} }), onDidChange: () => ({ dispose() {} }), dispose() {} }),
      workspaceFolders: [{ uri: { fsPath: root } }], getConfiguration: () => ({ get: (k, d) => ({ coachRuntime: 'agent-sdk', proxyUrl: 'https://observation.invalid/v1' })[k] ?? d }) },
    window: { createOutputChannel: () => ({ appendLine() {} }), showOpenDialog: async () => undefined, showWarningMessage: async () => '확인하고 보내기', showInformationMessage: async () => undefined },
    commands: { executeCommand: async () => undefined },
    RelativePattern: class { constructor(base, pattern) { this.base = base; this.pattern = pattern; } },
    Uri: { file: fsPath => ({ fsPath }), joinPath: (u, ...n) => ({ fsPath: path.join(u.fsPath, ...n) }) },
    ProgressLocation: { Window: 10 },
  };
  const module = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, {
    module, exports: module.exports, runtime, console, process: { ...process, env: { PATH: process.env.PATH } },
    require: id => id === 'vscode' ? vscode : require(id),
    // Scripted fetch rejections share the host realm's Error identity, as native fetch does.
    Error, Buffer, URL, TextEncoder, TextDecoder, AbortController, AbortSignal, DOMException, crypto: globalThis.crypto, setTimeout, clearTimeout, setInterval, clearInterval, performance, structuredClone,
    fetch: service,
  });
  const { ChatPanelProvider, FOLDER_CONSENT_KEY, setOutboundPresenter, OBSERVATION_ASSETS } = module.exports;
  const p = Object.create(ChatPanelProvider.prototype);
  Object.assign(p, {
    context: { globalStorageUri: { fsPath: path.join(top, 'storage') }, workspaceState: { get: (k, d) => state.get(k) ?? d, update: async (k, v) => state.set(k, copy(v)) }, globalState: { get: k => global.get(k), update: async (k, v) => global.set(k, v) }, secrets: { get: async () => 'synthetic-token' }, subscriptions: [] },
    nativeHistoryScope: 'task-a', pendingSends: 0, activeStreams: new Map(), delegationControls: new Map(), turnTimelines: new Map(), turnRequests: new Map(),
    _instructorMode: { isInstructor: false, onTurnSuccess() {}, async revertModelOnTurnError() {} }, cachedProfile: profile, accessState: null, servedWorkspaceRoot: null,
    getHistory: () => history, appendHistory: async items => { for (const it of items) history.push(copy(it)); },
    post: async m => { posts.push(copy(m)); }, postConfig: async () => {}, getCoach: () => ({ name: '코치', personality: '', configured: true }),
    ensureProfile: async () => profile, loadAccess: async () => {},
    pullQuestResultFromPreview: async () => {}, elementQueue: { take: () => undefined }, verifySession: { running: false, takeCoachContext: () => null, endTurn() {} },
    isCurriculumRuntimeEnabled: () => false, takeProjectSwitchBrief: async () => null, isLearningWikiEnabled: () => false,
    crBlobSinkFor: () => undefined, savePastedImages: async () => ({ note: '' }), commitAttachedImages: () => '',
    resolveCoachCwd: () => root, crSdkResults: { reset() {}, onToolUse() {}, onToolResult() {} }, liveServer: { currentUrl: () => undefined },
    buildBrowserMcpHost: () => ({}), saveAgentMdIfPresent: async () => {}, observationWrites: Promise.resolve(), sitePublisher: () => ({ available: () => false }),
    provenanceRecorder: () => null, spool, maybeOfferSdkSeed: async () => {}, funnel: { emit() {} },
    currentTaskStore: () => ({ getView: () => ({ activeTaskId: 'task-a', tasks: [{ id: 'task-a', title: '작업' }], archived: [] }) }),
  });
  global.set(FOLDER_CONSENT_KEY, { 'act-1': { [root]: { level: 'read', at: 1 } } });
  setOutboundPresenter(async manifest => { confirmations.push(copy(manifest)); return true; });
  const handle = message => p.handleMessage({activityId:'a1',taskId:'task-a',...message});
  return {p,root,posts,requests,confirmations,state,
    setMode(value) { mode = value; waiting = false; },
    get waiting() { return waiting; },
    handle,
    async write(next) {
      files = next;
      const before = calls;
      await handle({type:'sendMessage',text:'파일을 만들어 줘',history:[],toolMode:'auto',userMessageId:`u-${calls+1}`});
      await p.observationWrites;
      assert.equal(calls, before + 1, JSON.stringify(posts.filter(m => m.type === 'streamError')));
      assert.ok(posts.some(m => m.type === 'streamEnd'), 'the actual send completes');
      assert.equal(posts.filter(m => m.type === 'streamError').length, 0, JSON.stringify(posts));
      assert.notEqual(p.nativeObservation.batch.incomplete, true);
      assert.equal(p.nativeObservation.guidance, undefined);
    },
    saved() { return copy([...state]); },
    snapshot() { return copy(p.nativeObservation.snapshot()); },
  };
}
