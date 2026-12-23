#!/usr/bin/env node
// Command line compiler.
//   node tools/stc.mjs program.st                 check and report
//   node tools/stc.mjs program.st -o program.wasm write the module
//   node tools/stc.mjs program.st --wat           print the text form
//   node tools/stc.mjs program.st --run 100       run 100 scans and print variables
import { readFileSync, writeFileSync } from 'node:fs';
import { compile, formatDiagnostic } from '../src/compiler/index.js';
import { Plc } from '../src/runtime/plc.js';

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1] ?? ''; };
const flag = (name) => { const i = args.indexOf(name); if (i >= 0) args.splice(i, 1); return i >= 0; };
const wat = flag('--wat'), debug = flag('--debug');
const out = option('-o'), scans = option('--run');
const [file] = args;
if (!file || args.length > 1 || (scans !== null && !/^\d+$/.test(scans)) || out === '') {
  console.error('usage: node tools/stc.mjs program.st [-o out.wasm] [--wat] [--run scans] [--debug]');
  process.exit(2);
}

const source = readFileSync(file, 'utf8');
const result = compile(source, { debug });
for (const d of result.diagnostics) console.error(formatDiagnostic(source, d));
if (!result.ok) process.exit(1);
if (out) writeFileSync(out, result.wasm);
if (wat) console.log(result.wat());
if (scans !== null) {
  const plc = await Plc.create(result);
  try {
    for (let i = 0; i < Number(scans); i++) plc.scan(10);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
  const show = (v) => (typeof v === 'bigint' ? `${v}` : v);
  for (const p of result.meta.programs) {
    for (const v of p.vars) console.log(`${p.name}.${v.name} = ${JSON.stringify(plc.read(`${p.name}.${v.name}`), (k, x) => show(x))}`);
  }
} else if (!out && !wat) {
  console.log(`${file}: ok, ${result.wasm.length} bytes of WebAssembly`);
}
