import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {EventEmitter, once} from 'node:events';
import {stripTypeScriptTypes} from 'node:module';
import {processEnded} from '../release/mas-sandbox-watch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-health-'));
  t.after(() => fs.rmSync(dir, {force:true,recursive:true}));
  return dir;
}
const original = 'function doPackageLocalExtensionsStream(forWeb: boolean, disableMangle: boolean, native: boolean): Stream {\n'
 + '\tes.merge(\n\t\t\t...localExtensionsDescriptions.map(extension => {\n'
 + '\t\t\t\treturn fromLocal(extension.path, forWeb, disableMangle)\n'
 + '\t\t\t\t\t.pipe(rename(p => p.dirname = `extensions/${extension.name}/${p.dirname}`));\n'
 + '\t\t\t})\n\t\t)\n}';
const run = (file,limit) => spawnSync(process.execPath,[path.join(root,'scripts/limit-vscode-extension-build-concurrency.mjs'),file],{
  timeout:10000,encoding:'utf8',env:{...process.env,HPS_EXTENSION_BUNDLE_CONCURRENCY:limit}
});

test('patch is idempotent and generated streams enforce the configured budget', {timeout:12000},async t=>{
  const file=path.join(temp(t),'extensions.ts');
  fs.writeFileSync(file,original);
  const first=run(file,'2');
  assert.equal(first.status,0,first.stderr);
  const patched=fs.readFileSync(file,'utf8');
  assert.equal(run(file,'2').status,0);
  assert.equal(fs.readFileSync(file,'utf8'),patched);
  const helper=stripTypeScriptTypes(patched.split('function doPackageLocalExtensionsStream')[0]);
  const create = new Function('es','process',helper+';return mergeExtensionStreamsWithConcurrency;');
  const es={through(){const stream=new EventEmitter();stream.end=()=>stream.emit('end');return stream;}};
  const get = cap => create(es,{nextTick:process.nextTick,env:{HPS_EXTENSION_BUNDLE_CONCURRENCY:cap}});
  for(const invalid of ['NaN','Infinity','0','-1','1.5','999999999999999999999']) {
    assert.throws(()=>get(invalid)([]),/positive safe integer/);
    assert.notEqual(run(file,invalid).status,0);
  }
  await once(get('2')([]),'end');
  let live=0,peak=0,done=0;
  const streams=Array.from({length:8},()=>()=>{
    const stream=new EventEmitter();
    peak=Math.max(peak,++live);
    stream.pipe=()=>setImmediate(()=>{live--;done++;stream.emit('end');});
    return stream;
  });
  await once(get('2')(streams),'end');
  assert.deepEqual([peak,done],[2,8]);
});

test('ambiguous or changed target fails unchanged',t=>{
  const file=path.join(temp(t),'extensions.ts');
  for(const source of [original+original,'upstream changed']) {
    fs.writeFileSync(file,source);
    assert.notEqual(run(file,'2').status,0);
    assert.equal(fs.readFileSync(file,'utf8'),source);
  }
});

test('a second launch cannot reach build setup while the first owns the checkout', {skip:process.platform!=='darwin'},t=>{
  const dir=temp(t);
  const git=spawnSync('git',['init','-q',dir],{timeout:5000});
  assert.equal(git.status,0);
  // Exercise the actual entry prologue. Never invoke the destructive build stages.
  const script=fs.readFileSync(path.join(root,'scripts/run-build.sh'),'utf8');
  const marker='# Source nvm and pin';
  assert.equal(script.split(marker).length,2);
  const folder=path.join(dir,'scripts');
  fs.mkdirSync(folder);
  fs.symlinkSync(path.join(root,'scripts/studio-build-health'),path.join(folder,'studio-build-health'),'dir');
  const file=path.join(folder,'run-build.sh');
  fs.writeFileSync(file,script.split(marker)[0]+'\nif [ "$1" = first ]; then bash "$0" second 9>&-; exit $?; fi\nexit 0\n');
  const launch=arg=>spawnSync('bash',[file,arg],{cwd:dir,timeout:10000,encoding:'utf8'});
  const busy=launch('first');
  assert.equal(busy.status,75,busy.stderr);
  assert.equal(launch('next').status,0);
});

test('process check distinguishes a live process from an invalid or ended one', {skip:process.platform!=='darwin'},()=>{
  assert.equal(processEnded(process.pid),false);
  assert.throws(()=>processEnded('nobody'));
  const done=spawnSync('/usr/bin/true',[],{timeout:5000});
  assert.equal(done.status,0);
  assert.equal(processEnded(done.pid),true);
});
