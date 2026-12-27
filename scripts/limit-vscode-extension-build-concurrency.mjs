#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import {nativeBuildCheck} from './studio-build-health/adapter.mjs';

const target = process.argv[2] || path.join('vscodium-base', 'vscode', 'build', 'lib', 'extensions.ts');
const limit = process.env.HPS_EXTENSION_BUNDLE_CONCURRENCY || '2';

if (!/^[1-9][0-9]*$/.test(limit) || !Number.isSafeInteger(Number(limit))) {
  throw new Error(`HPS_EXTENSION_BUNDLE_CONCURRENCY must be a positive integer, got: ${limit}`);
}

const helperAnchor = 'function doPackageLocalExtensionsStream(forWeb: boolean, disableMangle: boolean, native: boolean): Stream {';
const helper = `function mergeExtensionStreamsWithConcurrency(streamFactories: (() => Stream)[]): Stream {
\tconst result = es.through();
\tconst configured = process.env['HPS_EXTENSION_BUNDLE_CONCURRENCY'] || '${limit}';
\tconst concurrency = Number(configured);
\tif (!/^[1-9][0-9]*$/.test(configured) || !Number.isSafeInteger(concurrency)) {
\t\tthrow new Error('HPS_EXTENSION_BUNDLE_CONCURRENCY must be a positive safe integer');
\t}
\tlet index = 0;
\tlet active = 0;

\tfunction pump(): void {
\t\twhile (active < concurrency && index < streamFactories.length) {
\t\t\tconst stream = streamFactories[index++]();
\t\t\tactive++;
\t\t\tstream.on('error', err => result.emit('error', err));
\t\t\tstream.on('end', () => {
\t\t\t\tactive--;
\t\t\t\tif (index >= streamFactories.length && active === 0) {
\t\t\t\t\t(result as any).end();
\t\t\t\t} else {
\t\t\t\t\tpump();
\t\t\t\t}
\t\t\t});
\t\t\tstream.pipe(result as any, { end: false });
\t\t}
\t}

\tprocess.nextTick(() => {
\t\tif (streamFactories.length === 0) { (result as any).end(); } else { pump(); }
\t});
\treturn result;
}

`;

const oldBlock = `\tes.merge(
\t\t\t...localExtensionsDescriptions.map(extension => {
\t\t\t\treturn fromLocal(extension.path, forWeb, disableMangle)
\t\t\t\t\t.pipe(rename(p => p.dirname = \`extensions/\${extension.name}/\${p.dirname}\`));
\t\t\t})
\t\t)`;

const newBlock = `\tmergeExtensionStreamsWithConcurrency(
\t\t\tlocalExtensionsDescriptions.map(extension => () => {
\t\t\t\treturn fromLocal(extension.path, forWeb, disableMangle)
\t\t\t\t\t.pipe(rename(p => p.dirname = \`extensions/\${extension.name}/\${p.dirname}\`));
\t\t\t})
\t\t)`;

let result = nativeBuildCheck('patch', target, JSON.stringify({limit, helper, helperAnchor, oldBlock, newBlock}));
if (result === null) {
  if (!fs.lstatSync(target).isFile()) throw Error('regular target required');
  const source = fs.readFileSync(target, 'utf8');
  if (source.includes('function mergeExtensionStreamsWithConcurrency(')) {
    if (!source.includes(newBlock) || !source.includes(helper)) throw Error('inconsistent patch or concurrency; use a clean source');
    result = 'unchanged';
  } else {
    if (source.split(helperAnchor).length !== 2 || source.split(oldBlock).length !== 2) {
      throw Error('expected exactly one helper anchor and extension merge block');
    }
    fs.writeFileSync(target, source.replace(helperAnchor, helper + helperAnchor).replace(oldBlock, newBlock));
    result = 'patched';
  }
}
if (result === 'unchanged') console.log('Extension build concurrency patch already applied to ' + target);
else if (result === 'patched') console.log('Limited VS Code extension bundle concurrency to ' + limit + ' in ' + target);
else throw Error('unexpected patch result');
