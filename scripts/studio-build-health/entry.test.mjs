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
  fs.copyFileSync(path.join(root,'scripts/reserve-build.sh'),path.join(folder,'reserve-build.sh'));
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

function buildFixture(t, native) {
  const dir=temp(t);
  assert.equal(spawnSync('git',['init','-q',dir],{timeout:5000}).status,0);
  const write=(file,body='exit 0\n')=>fs.writeFileSync(path.join(dir,file),body);
  fs.mkdirSync(path.join(dir,'scripts'));
  fs.mkdirSync(path.join(dir,'vscodium-base/icons'),{recursive:true});
  for (const name of ['build-all.sh','reserve-build.sh']) {
    fs.copyFileSync(path.join(root,'scripts',name),path.join(dir,'scripts',name));
  }
  if (native) {
    const crate=path.join(root,'scripts/studio-build-health');
    assert(fs.existsSync(path.join(crate,'target/release/studio-build-health')));
    fs.symlinkSync(crate,path.join(dir,'scripts/studio-build-health'),'dir');
  }
  const prologue=fs.readFileSync(path.join(root,'scripts/run-build.sh'),'utf8').split('# Source nvm and pin');
  assert.equal(prologue.length,2);
  write('scripts/run-build.sh',prologue[0]+'echo nested >> phases\n');
  write('hypeproof-studio.env','echo setup >> phases\n');
  for(const name of ['check-env','install-brand-assets','apply-product-overrides']) write('scripts/'+name+'.sh');
  for(const name of ['icons/build_icons','get_repo','prepare_src','prepare_vscode']) write('vscodium-base/'+name+'.sh');
  write('scripts/inject-builtin-extensions.sh','echo inject >> phases\n');
  write('scripts/verify-branding.sh',`
    status=0
    bash scripts/build-all.sh --inject || status=$?
    test "$status" -eq 75 || exit 22
    echo verify >> phases
  `);
  return dir;
}

for(const native of [true,false]) {
  const built=fs.existsSync(path.join(root,'scripts/studio-build-health/target/release/studio-build-health'));
  test('checkout lease spans setup through verification '+(native?'Rust':'source'),{skip:native && !built},t=>{
    const dir=buildFixture(t,native);
    const sibling=buildFixture(t,native);
    const run=(body)=>spawnSync('bash',['-c',body],{
      cwd:dir,encoding:'utf8',timeout:15000,env:{...process.env,SIBLING:sibling}
    });
    const phases=path.join(dir,'phases');
    const busy=run(`
      set -eu
      REPO_ROOT="$PWD"
      source scripts/reserve-build.sh
      reserve_studio_checkout outer
      for mode in --inject --rebrand --full; do
        status=0
        bash scripts/build-all.sh "$mode" || status=$?
        test "$status" -eq 75
      done
      status=0
      bash scripts/run-build.sh || status=$?
      test "$status" -eq 75
      status=0
      HPS_BUILD_PARENT="$$" bash scripts/run-build.sh 9>>.git/studio-build.lock || status=$?
      test "$status" -eq 75
      (cd "$SIBLING" && bash scripts/build-all.sh --inject)
    `);
    assert.equal(busy.status,0,busy.stderr);
    assert(!fs.existsSync(phases));
    assert.equal(fs.readFileSync(path.join(sibling,'phases'),'utf8'),'setup\ninject\n');
    const mismatch=run('exec 9>>unrelated; HPS_BUILD_PARENT="$$" bash scripts/run-build.sh; exit $?');
    assert.equal(mismatch.status,2,mismatch.stderr);
    assert(!fs.existsSync(phases));
    const fresh=run('exec 9>>.git/studio-build.lock; HPS_BUILD_PARENT="$$" bash scripts/run-build.sh; exit $?');
    assert.equal(fresh.status,0,fresh.stderr);
    assert.equal(fs.readFileSync(phases,'utf8'),'nested\n');
    fs.unlinkSync(phases);
    for (const mode of ['--full','--rebrand','--inject']) {
      const free=run('bash scripts/build-all.sh '+mode);
      assert.equal(free.status,0,free.stderr);
      assert.equal(fs.readFileSync(phases,'utf8'),mode==='--inject'?'setup\ninject\n':'setup\ninject\nnested\nverify\n');
      fs.unlinkSync(phases);
    }
    fs.writeFileSync(path.join(dir,'scripts/check-env.sh'),'exit 33\n');
    assert.equal(run('bash scripts/build-all.sh --full').status,33);
    assert.equal(run('bash scripts/build-all.sh --inject').status,0);
  });
}
