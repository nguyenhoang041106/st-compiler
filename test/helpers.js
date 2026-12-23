import assert from 'node:assert/strict';
import { compile, formatDiagnostic } from '../src/compiler/index.js';
import { Plc } from '../src/runtime/plc.js';

export function build(source, options) {
  const out = compile(source, options);
  assert.ok(out.ok, out.diagnostics.map((d) => formatDiagnostic(source, d)).join('\n'));
  return out;
}

export async function load(source, options) {
  return Plc.create(build(source, options));
}

// Wraps statements in a program called p.
export const prog = (vars, body) => `PROGRAM p\nVAR\n${vars}\nEND_VAR\n${body}\nEND_PROGRAM\n`;

// Runs `scans` scans and returns the values of the named variables of program p.
export async function run(source, names, scans = 1, dt = 10) {
  const plc = await load(source);
  for (let i = 0; i < scans; i++) plc.scan(dt);
  return Object.fromEntries(names.map((n) => [n, plc.read(n.includes('.') && n.startsWith('p.') ? n : `p.${n}`)]));
}
