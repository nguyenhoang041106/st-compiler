import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers.js';
import { Debugger } from '../src/runtime/debugger.js';

const SOURCE = `FUNCTION_BLOCK Counter
VAR_INPUT step : INT; END_VAR
VAR_OUTPUT value : INT; END_VAR

value := value + step;
END_FUNCTION_BLOCK
FUNCTION twice : INT
VAR_INPUT n : INT; END_VAR
twice := n * 2;
END_FUNCTION
PROGRAM p
VAR a, b : INT; c : Counter; END_VAR
a := a + 1;
c(step := a);
b := twice(c.value);
IF b > 4 THEN
  b := 0;
END_IF;
END_PROGRAM
`;

async function session(source = SOURCE) {
  const plc = await load(source);
  return { plc, dbg: new Debugger(plc) };
}
const at = (where) => where && [where.line, where.pou, where.stack.map((f) => `${f.pou}:${f.line}`).join(' ')];

test('stops before the statement at a breakpoint', async () => {
  const { plc, dbg } = await session();
  dbg.setBreakpoints([15]);
  assert.deepEqual(at(dbg.run()), [15, 'p', 'p:15']);
  assert.deepEqual([plc.read('p.a'), plc.read('p.c.value'), plc.read('p.b'), plc.scans], [1, 1, 0, 0]);
});

test('continue runs on to the next time the breakpoint is reached', async () => {
  const { plc, dbg } = await session();
  dbg.setBreakpoints([15]);
  dbg.run();
  assert.equal(dbg.run(), null);      // the rest of this scan
  assert.equal(dbg.run().line, 15);
  assert.deepEqual([plc.scans, plc.read('p.a'), plc.read('p.c.value')], [1, 2, 3]);
});

test('a breakpoint that is not reached lets the scan finish', async () => {
  const { plc, dbg } = await session();
  dbg.setBreakpoints([17]);
  assert.equal(dbg.run(), null);
  assert.equal(dbg.run().line, 17);   // b passes 4 in the second scan
  assert.equal(plc.read('p.b'), 6);
});

test('a breakpoint on a line with no statement moves down to the next one', async () => {
  const { dbg } = await session();
  assert.deepEqual(dbg.setBreakpoints([4, 12, 99]), [5, 13]);
});

test('step into goes into blocks and functions', async () => {
  const { dbg } = await session();
  const seen = [];
  for (let i = 0; i < 7; i++) seen.push(at(dbg.stepInto()));
  assert.deepEqual(seen, [
    [13, 'p', 'p:13'],
    [14, 'p', 'p:14'],
    [5, 'Counter', 'p:14 Counter:5'],
    [15, 'p', 'p:15'],
    [9, 'twice', 'p:15 twice:9'],
    [16, 'p', 'p:16'],
    null,
  ]);
});

test('step over runs a call without stopping inside it', async () => {
  const { plc, dbg } = await session();
  dbg.stepInto();
  dbg.stepOver();
  assert.equal(dbg.stepOver().line, 15);
  assert.equal(plc.read('p.c.value'), 1);
});

test('step over still stops at a breakpoint inside the call', async () => {
  const { dbg } = await session();
  dbg.setBreakpoints([5]);
  dbg.stepInto();
  dbg.stepOver();
  assert.equal(dbg.stepOver().line, 5);
});

test('step out returns to the caller', async () => {
  const { dbg } = await session();
  dbg.setBreakpoints([5]);
  dbg.run();
  assert.deepEqual(at(dbg.stepOut()), [15, 'p', 'p:15']);
});

test('the frames name the instance a block is working on', async () => {
  const { plc, dbg } = await session();
  dbg.setBreakpoints([5]);
  const where = dbg.run();
  assert.equal(where.stack[1].self, plc.resolve('p.c').address);
});

test('a value written while paused stays when execution goes on', async () => {
  const { plc, dbg } = await session();
  dbg.setBreakpoints([14]);
  dbg.run();
  dbg.write('p.a', 10);
  assert.equal(plc.read('p.a'), 10);
  dbg.stepOver();
  dbg.stepOver();
  assert.deepEqual([plc.read('p.a'), plc.read('p.c.value'), plc.read('p.b')], [10, 10, 20]);
});

test('a value forced while paused holds from that point on', async () => {
  const { plc, dbg } = await session();
  dbg.setBreakpoints([15]);
  dbg.run();
  dbg.force('p.c.value', 7);
  dbg.stepOver();
  assert.equal(plc.read('p.b'), 14);
});

test('pausing and stepping gives the same results as running freely', async () => {
  const free = await load(SOURCE);
  for (let i = 0; i < 4; i++) free.scan(10);
  const { plc, dbg } = await session();
  while (plc.scans < 4) dbg.stepInto();
  assert.deepEqual(plc.bytes, free.bytes);
});

test('the clock moves once per scan however many steps it takes', async () => {
  const { plc, dbg } = await session();
  dbg.stepInto(25);
  dbg.stepInto(25);
  dbg.stepInto(25);
  assert.equal(plc.time, 25);
});

test('a fault while stepping names the line and ends the pause', async () => {
  const { plc, dbg } = await session(`PROGRAM p
VAR a, b : INT; END_VAR
a := 1;
a := a / b;
END_PROGRAM
`);
  dbg.stepInto();
  dbg.stepInto();
  assert.throws(() => dbg.stepInto(), /division by zero \(line 4/);
  assert.equal(dbg.paused, null);
  assert.equal(plc.read('p.a'), 1);
});

test('reset forgets the pause and starts again', async () => {
  const { plc, dbg } = await session();
  dbg.setBreakpoints([15]);
  dbg.run();
  dbg.reset();
  assert.deepEqual([dbg.paused, plc.read('p.a'), plc.time], [null, 0, 0]);
  assert.equal(dbg.run().line, 15);
});

test('needs code compiled for debugging', async () => {
  const plc = await load(SOURCE, { debug: false });
  assert.throws(() => new Debugger(plc), /debug/);
});

test('a variable can be written and forced by where it lives, not only by name', async () => {
  const { plc, dbg } = await session();
  const where = plc.resolve('p.c.value');
  dbg.setBreakpoints([15]);
  dbg.run();
  dbg.force(where, 30);
  dbg.stepOver();
  assert.equal(plc.read('p.b'), 60);
  assert.equal(plc.forced(where), 30);
  dbg.unforce(where);
  assert.equal(plc.forced(where), undefined);
  assert.equal(plc.forced('p.c.value'), undefined);
});
