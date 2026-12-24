import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Session, SCAN_MS } from '../src/ui/session.js';
import { EXAMPLES } from '../src/machines/index.js';

const source = (id) => readFileSync(new URL(`../src/examples/${id}.st`, import.meta.url), 'utf8');
const example = (id) => EXAMPLES.find((e) => e.id === id);

async function open(id, text = source(id)) {
  const session = new Session();
  const result = await session.load(example(id), text);
  assert.ok(result.ok, result.diagnostics.map((d) => d.message).join('; '));
  return session;
}

test('every example compiles without warnings and runs', async () => {
  for (const e of EXAMPLES) {
    const session = new Session();
    const result = await session.load(e, source(e.id));
    assert.deepEqual(result.diagnostics.map((d) => `${e.id}:${d.line} ${d.message}`), []);
    session.run();
    session.tick(1000);
    assert.equal(session.state, 'running', `${e.id}: ${session.fault?.message}`);
    assert.equal(session.plc.scans, 1000 / SCAN_MS);
  }
});

test('time passes only while running, one scan per 10 ms', async () => {
  const session = await open('sorter');
  assert.equal(session.state, 'ready');
  session.tick(100);
  assert.equal(session.plc.scans, 0);
  session.run();
  session.tick(25);
  session.tick(5);
  assert.deepEqual([session.plc.scans, session.machine.time], [3, 30]);
  session.pause();
  session.tick(100);
  assert.equal(session.plc.scans, 3);
  assert.equal(session.state, 'stopped');
});

test('a long gap between frames is not made up all at once', async () => {
  const session = await open('sorter');
  session.run();
  session.tick(60000);
  assert.ok(session.plc.scans <= 200, `${session.plc.scans}`);
});

test('a breakpoint stops the run with the machine frozen', async () => {
  const session = await open('cylinders');
  assert.deepEqual(session.setBreakpoints([31]), [31]);
  session.run();
  session.tick(500);
  assert.equal(session.state, 'paused');
  assert.equal(session.where.line, 31);
  assert.equal(session.machine.time, 0);
  session.stepScan();
  assert.equal(session.machine.time, SCAN_MS);
  assert.equal(session.state, 'stopped');
});

test('stepping moves the machine only when a scan completes', async () => {
  const session = await open('cylinders');
  session.stepInto();
  assert.equal(session.state, 'paused');
  let steps = 1;
  while (session.state === 'paused') { session.stepOver(); steps++; assert.ok(steps < 100); }
  assert.equal(session.machine.time, SCAN_MS);
  assert.equal(session.plc.scans, 1);
});

test('continue after a breakpoint carries on into later scans', async () => {
  const session = await open('cylinders');
  session.setBreakpoints([31]);
  session.run(); session.tick(100);
  session.run(); session.tick(100);
  assert.deepEqual([session.state, session.plc.scans], ['paused', 1]);
});

test('a fault stops the session and says why; reset recovers', async () => {
  const session = await open('tour', `PROGRAM p VAR a, b : INT; END_VAR a := a + 1; IF a = 3 THEN a := a / b; END_IF; END_PROGRAM`);
  session.run();
  session.tick(100);
  assert.equal(session.state, 'fault');
  assert.match(session.fault.message, /division by zero/);
  session.run();
  session.tick(100);
  assert.equal(session.state, 'fault');
  session.reset();
  assert.deepEqual([session.state, session.plc.read('p.a')], ['ready', 0]);
});

test('source with errors is reported and the old program is kept', async () => {
  const session = await open('tour');
  const before = session.plc;
  const result = await session.load(example('tour'), 'PROGRAM p x := 1; END_PROGRAM');
  assert.equal(result.ok, false);
  assert.equal(session.plc, before);
});

test('breakpoints are kept across reload and reset', async () => {
  const session = await open('cylinders');
  session.setBreakpoints([31]);
  await session.load(example('cylinders'), source('cylinders'));
  session.run(); session.tick(100);
  assert.equal(session.where.line, 31);
  session.reset();
  session.run(); session.tick(100);
  assert.equal(session.where.line, 31);
});

test('a forced input beats the machine', async () => {
  const session = await open('cylinders');
  session.run();
  session.force('%IX0.4', true);
  session.tick(100);
  assert.equal(session.plc.read('ClampAndStamp.startPb'), true);
  session.unforce('%IX0.4');
  session.tick(100);
  assert.equal(session.plc.read('ClampAndStamp.startPb'), false);
});

test('names the program gives to addresses', async () => {
  const session = await open('cylinders');
  assert.equal(session.nameAt('%IX0.1'), 'a1');
  assert.equal(session.nameAt('%QX0.2'), 'bOut');
  assert.equal(session.nameAt('%IX9.0'), null);
});

test('a force set on a terminal address is the same force as on the variable there', async () => {
  const session = await open('tour', 'PROGRAM p VAR i AT %IX0.3 : BOOL; w AT %QW1 : INT; END_VAR END_PROGRAM');
  const { plc } = session;
  session.force('%IX0.3', true);
  assert.equal(plc.forced(plc.resolve('p.i')), true);
  session.unforce(plc.resolve('p.i'));
  assert.equal(plc.forced('%IX0.3'), undefined);
  session.force(plc.resolve('p.w'), 7);
  assert.equal(plc.forced('%QW1'), 7);
});

test('a program with slow scans gives the page back instead of catching up', async () => {
  const session = await open('tour', 'PROGRAM p VAR i, j : DINT; END_VAR FOR i := 1 TO 900000 DO j := j + i; END_FOR; END_PROGRAM');
  session.run();
  const before = performance.now();
  session.tick(1000);
  const took = performance.now() - before;
  assert.ok(session.plc.scans >= 1 && session.plc.scans < 100, `${session.plc.scans} scans`);
  assert.ok(took < 400, `one tick took ${took.toFixed(0)} ms`);
});
