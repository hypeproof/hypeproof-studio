// Node 22 entry point for source-only PR and Mac build checkouts.
// Read fixed-size blocks, retaining enough context on both sides of a hit.
import fs from 'node:fs';
import path from 'node:path';

const rules = JSON.parse(fs.readFileSync(new URL('branding.json', import.meta.url)));
const paths = new Set();
const skip = new Set();
const bytes = Buffer.alloc(65536 + 128);
const visible = s => s.replaceAll('\0', '').replaceAll('\r', '\\r').replaceAll('\n', '\\n');

function collect(file) {
  if (/(?:^|\/)(?:node_modules|dist\/vendor|policies)(?:\/|$)/.test(file)) return;
  const stat = fs.statSync(file);
  if (stat.isDirectory()) {
    for (const entry of fs.readdirSync(file, {withFileTypes: true})) {
      if (!entry.isSymbolicLink()) collect(path.join(file, entry.name));
    }
  } else if (!stat.isFile()) {
    throw Error('unsupported branding input');
  } else if (!/license|notice|attribution|third.?party|credits/i.test(path.basename(file))) {
    paths.add(file);
  }
}

function scan(file) {
  const text = rules.text.includes(path.extname(file).slice(1));
  const fd = fs.openSync(file, 'r');
  const snippets = [];
  let warning = false, offset = 0, start = 0;
  try {
    for (;;) {
      const n = fs.readSync(fd, bytes, offset, bytes.length - offset);
      if (!text && bytes.subarray(offset, offset+n).includes(0)) return {};
      const size = offset+n;
      if (n && size <= 128) { offset = size; continue; }
      const end = n ? size-64 : size;
      if (snippets.length < 3) {
        const block = bytes.toString('latin1', 0, size);
        const token = /codium/ig;
        token.lastIndex = start;
        for (let hit; (hit = token.exec(block)) && hit.index < end;) {
          const i = hit.index, j = token.lastIndex;
          const adjacent = ([a,b]) => i >= a.length &&
            block.slice(i-a.length,i).toLowerCase() === a.toLowerCase() &&
            block.slice(j,j+b.length).toLowerCase() === b.toLowerCase();
          if (rules.ignore.some(adjacent)) continue;
          if (adjacent(rules.toast)) { warning = true; continue; }
          snippets.push(visible(bytes.toString('utf8', Math.max(0,i-50), Math.min(size,j+50))));
          if (snippets.length === 3) break;
        }
      }
      if (!n || (text && snippets.length === 3)) return {snippets,warning};
      bytes.copy(bytes,0,end-64,size);
      offset = 128;
      start = 64;
    }
  } finally { fs.closeSync(fd); }
}

function main(args) {
  for (let i=0; i<args.length; i++) {
    if (args[i] === '--exclude-file') skip.add(path.normalize(args[++i]));
    else collect(path.normalize(args[i]));
  }
  const hits = [], warnings = [];
  for (const file of [...paths].sort()) {
    if (skip.has(file)) continue;
    const {snippets,warning} = scan(file);
    if (snippets?.length) {
      for (const snippet of snippets) console.log(`      ${visible(file)}: …${snippet}…`);
      hits.push(visible(file));
    } else if (warning) warnings.push(visible(file));
  }
  if (warnings.length) {
    console.log("  ! Known reload-toast leak ('Please reload VSCodium to enable…', #356) in:");
    for (const name of warnings) console.log('      '+name);
  }
  if (hits.length) {
    console.log("  Residual 'codium' found in:");
    for (const name of hits) console.log('      '+name);
    process.exitCode = 1;
  }
}
try { main(process.argv.slice(2)); }
catch (error) { console.error('check-residual-branding:', error.message); process.exitCode = 2; }
