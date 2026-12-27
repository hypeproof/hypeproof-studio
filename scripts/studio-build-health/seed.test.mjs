// Exercise source-only checkouts as well as a locally built release helper.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import * as installed from '../release/sdk-seed-assets.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const original = path.resolve(here, '../release/sdk-seed-assets.mjs');
const v = '9.8.7';
const platforms = ['darwin-arm64','win32-x64'];
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seed bytes '));
  t.after(() => fs.rmSync(dir, {force:true,recursive:true}));
  return dir;
}
async function sourceCopy(dir) {
  const file = path.join(dir, 'release/sdk-seed-assets.mjs');
  fs.mkdirSync(path.dirname(file));
  fs.mkdirSync(path.join(dir, 'studio-build-health'));
  fs.copyFileSync(original, file);
  fs.copyFileSync(path.join(here, 'adapter.mjs'), path.join(dir, 'studio-build-health/adapter.mjs'));
  return import(pathToFileURL(file).href);
}
function stage(dir,platform,bytes) {
  const name=installed.seedAssetName(platform,v);
  const sha256=createHash('sha256').update(bytes).digest('hex');
  const integrity=createHash('sha512').update(bytes).digest('base64');
  fs.writeFileSync(path.join(dir,name),bytes);
  fs.writeFileSync(path.join(dir,name+'.sha256'),sha256+'  '+name+'\n');
  return {platform,name,size:bytes.length,sha256,npmIntegrity:'sha512-'+integrity};
}

test('source path streams both manifest digests on one bounded read pass',async t=>{
  const dir=fixture(t), source=await sourceCopy(dir);
  const bytes=Buffer.alloc(1024*1024+17,0xaf);
  const seed=stage(dir,platforms[0],bytes);
  const read=fs.readSync, whole=fs.readFileSync;
  let total=0;
  t.mock.method(fs,'readFileSync',function(file,...args){
    if(String(file).endsWith('.tgz')) assert.fail('whole seed read');
    return whole(file,...args);
  });
  t.mock.method(fs,'readSync',function(fd,buf,...args){
    assert.ok(buf.length<=256*1024);
    const n=read(fd,buf,...args);
    total+=n;
    return n;
  });
  assert.deepEqual(source.buildSeedManifest(dir,v,[platforms[0]]).seeds,[seed]);
  assert.equal(total,bytes.length);
});

test('manifest serialization, boundary sizes and independent recheck agree',async t=>{
  const dir=fixture(t), source=await sourceCopy(dir);
  for(const size of [0,1,65535,65536,65537,524307]){
    const seeds=platforms.map((p,i)=>stage(dir,p,Buffer.alloc(size+i,i+129)));
    const manifest={schema:'hps-sdk-seed/1',sdkVersion:v,seeds};
    const result=spawnSync(process.execPath,[original,'manifest',dir,v],{encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    assert.equal(fs.readFileSync(path.join(dir,'sdk-seed.json'),'utf8'),JSON.stringify(manifest,null,2)+'\n');
    assert.deepEqual(source.buildSeedManifest(dir,v),manifest);
    for(const api of [source,installed])assert.deepEqual(api.checkSeedDirectory(dir,v),[]);
    fs.appendFileSync(path.join(dir,seeds[0].name),'x');
    for(const api of [source,installed])assert.equal(api.checkSeedDirectory(dir,v).length,2);
  }
});

test('non-file seed inputs are refused',async t=>{
  const dir=fixture(t), source=await sourceCopy(dir);
  const file=path.join(dir,installed.seedAssetName(platforms[0],v));
  fs.mkdirSync(file);
  for(const api of [source,installed])assert.throws(()=>api.buildSeedManifest(dir,v,[platforms[0]]));
  if(process.platform!=='win32'){
    fs.rmdirSync(file);
    fs.writeFileSync(path.join(dir,'other'),'x');
    fs.symlinkSync('other',file);
    for(const api of [source,installed])assert.throws(()=>api.buildSeedManifest(dir,v,[platforms[0]]));
  }
});


test('a CLI started through a versioned installation link writes and checks the manifest',
  {skip:process.platform==='win32'}, t=>{
    const dir=fixture(t), link=path.join(dir,'current');
    fs.symlinkSync(path.dirname(original),link,'dir');
    const file=path.join(link,path.basename(original));
    const seed=stage(dir,platforms[0],Buffer.from('fixture'));
    const cli=op=>spawnSync(process.execPath,[file,op,dir,v,JSON.stringify([platforms[0]])],{encoding:'utf8'});
    const output=cli('manifest');
    assert.equal(output.status,0,output.stderr);
    assert.match(output.stdout,/PASS staged/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'sdk-seed.json'),'utf8')).seeds,[seed]);
    fs.appendFileSync(path.join(dir,seed.name),'x');
    assert.equal(cli('check').status,1);
  });
