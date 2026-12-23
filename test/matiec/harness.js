// Runs a program through MATIEC (an independent IEC 61131-3 compiler, ST to C)
// and through this compiler, scan by scan.
//
// MATIEC is looked for in $MATIEC_DIR (the folder holding iec2c and lib/).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { load } from '../helpers.js';

export const MATIEC = process.env.MATIEC_DIR;
export const available = !!MATIEC && existsSync(join(MATIEC, 'iec2c'));

const CONFIGURATION = `
CONFIGURATION Config0
  RESOURCE Res0 ON PLC
    TASK task0(INTERVAL := T#10ms, PRIORITY := 0);
    PROGRAM instance0 WITH task0 : main;
  END_RESOURCE
END_CONFIGURATION
`;

// Every scalar reachable from the program's variables, as [our path, C expression, type].
function leaves(vars) {
  const out = [];
  const visit = (path, c, type) => {
    if (type.k === 'elem' || type.k === 'enum') out.push([path, c, type]);
    else if (type.k === 'struct') for (const f of type.fields) visit(`${path}.${f.name}`, `${c}.${f.name.toUpperCase()}`, f.type);
    else if (type.k === 'array') {
      const { lo, hi } = type.dims[0];
      assert.equal(type.dims.length, 1, 'the harness handles one-dimensional arrays');
      for (let i = lo; i <= hi; i++) visit(`${path}[${i}]`, `${c}.table[${i - lo}]`, type.elem);
    } else if (type.k === 'fb') {
      // Only what a program can see; internals differ between the libraries.
      for (const f of type.fields) {
        if (type.lib && f.section !== 'output') continue;
        if (f.byRef || f.section === 'temp') continue;
        const scalar = f.type.k === 'elem' || f.type.k === 'enum';
        visit(`${path}.${f.name}`, `${c}.${f.name.toUpperCase()}${scalar || f.type.k === 'fb' ? '' : '.value'}${scalar ? '.value' : ''}`, f.type);
      }
    }
  };
  for (const v of vars) {
    const c = `RES0__INSTANCE0.${v.name.toUpperCase()}`;
    visit(v.name, v.type.k === 'fb' ? c : `${c}.value`, v.type);
  }
  return out;
}

function printer([, c, type]) {
  if (type.k === 'enum') return `printf("%d\\n", (int)${c});`;
  if (type.name === 'TIME') return `printf("%lld\\n", (long long)${c}.tv_sec * 1000 + ${c}.tv_nsec / 1000000);`;
  if (type.name === 'REAL') return `printf("%.9g\\n", (double)${c});`;
  if (type.name === 'LREAL') return `printf("%.17g\\n", (double)${c});`;
  if (['ULINT', 'LWORD', 'UDINT', 'DWORD', 'UINT', 'WORD', 'USINT', 'BYTE', 'BOOL'].includes(type.name)) return `printf("%llu\\n", (unsigned long long)${c});`;
  return `printf("%lld\\n", (long long)${c});`;
}

function normalise(value, type) {
  if (type.k === 'enum') return String(type.values.find((v) => v.name === value)?.value ?? value);
  if (type.name === 'BOOL') return value ? '1' : '0';
  return String(value);
}

function same(expected, actual, type) {
  // -0 counts as 0: MATIEC's ABS is written as a comparison and keeps the sign.
  if (type.name === 'REAL') return Math.fround(Number(expected)) === actual || (expected.includes('nan') && Number.isNaN(actual));
  if (type.name === 'LREAL') return Number(expected) === actual || (expected.includes('nan') && Number.isNaN(actual));
  return expected === normalise(actual, type);
}

// `source` must hold PROGRAM main. `inputs(scan)` gives {variable: value} to set
// before that scan in both implementations.
export async function compare(source, { scans = 1, dt = 10, inputs = () => ({}), ignore = [], label = '' } = {}) {
  const plc = await load(source);
  const vars = plc.meta.programs.find((p) => p.name.toLowerCase() === 'main').vars;
  const list = leaves(vars).filter(([path]) => !ignore.includes(path));
  assert.ok(list.length > 0, 'nothing to compare');
  const dir = mkdtempSync(join(tmpdir(), 'stc-matiec-'));
  try {
    writeFileSync(join(dir, 'p.st'), source + CONFIGURATION);
    execFileSync(join(MATIEC, 'iec2c'), ['-I', join(MATIEC, 'lib'), '-T', dir, join(dir, 'p.st')], { stdio: 'pipe' });
    const steps = [];
    for (let k = 1; k <= scans; k++) {
      const set = Object.entries(inputs(k)).map(([name, v]) => `RES0__INSTANCE0.${name.toUpperCase()}.value = ${Number(v)};`).join('\n  ');
      const ms = k * dt;
      steps.push(`  __CURRENT_TIME.tv_sec = ${Math.floor(ms / 1000)}; __CURRENT_TIME.tv_nsec = ${(ms % 1000) * 1000000};
  ${set}
  config_run__(${k - 1});
  dump();`);
    }
    writeFileSync(join(dir, 'main.c'), `
#include <stdio.h>
#include "iec_std_lib.h"
#include "POUS.h"
TIME __CURRENT_TIME;
BOOL __DEBUG;
extern MAIN RES0__INSTANCE0;
void config_init__(void);
void config_run__(unsigned long tick);
static void dump(void) {
  ${list.map(printer).join('\n  ')}
}
int main(void) {
  config_init__();
${steps.join('\n')}
  return 0;
}
`);
    execFileSync('gcc', ['-fwrapv', '-w', '-O0', '-I', dir, '-I', join(MATIEC, 'lib', 'C'), '-o', join(dir, 'a.out'),
      join(dir, 'main.c'), join(dir, 'Config0.c'), join(dir, 'Res0.c'), '-lm'], { stdio: 'pipe' });
    const lines = execFileSync(join(dir, 'a.out'), { maxBuffer: 64 * 1024 * 1024 }).toString().split('\n');
    let at = 0, compared = 0;
    for (let k = 1; k <= scans; k++) {
      for (const [name, v] of Object.entries(inputs(k))) plc.write(`main.${name}`, v);
      plc.scan(dt);
      for (const [path, , type] of list) {
        const actual = plc.read(`main.${path}`);
        const expected = lines[at++];
        compared++;
        assert.ok(same(expected, actual, type), `${label} scan ${k}: ${path} is ${actual} here, ${expected} in MATIEC\n${source}`);
      }
    }
    return compared;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
