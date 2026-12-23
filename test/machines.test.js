import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load } from './helpers.js';
import { cycle } from '../src/machines/base.js';
import sorter from '../src/machines/sorter.js';
import traffic from '../src/machines/traffic.js';
import tank from '../src/machines/tank.js';
import lift from '../src/machines/lift.js';
import cylinders from '../src/machines/cylinders.js';

const example = (name) => readFileSync(new URL(`../src/examples/${name}.st`, import.meta.url), 'utf8');

// Runs `seconds` of machine time. `script(ms, machine)` plays the person.
async function simulate(kind, source, seconds, script = () => {}, seed = 1) {
  const plc = await load(source);
  const machine = kind.create(seed);
  for (let ms = 0; ms < seconds * 1000; ms += 10) {
    script(ms, machine);
    cycle(plc, machine, 10);
  }
  return { plc, machine };
}
const texts = (machine) => [...new Set(machine.violations.map((v) => v.text))];
const startAt = (when) => (ms, m) => { if (ms === when) m.press('start'); };

// ------------------------------------------------------------------ sorter

test('sorter: the example sorts every box', async () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const { machine } = await simulate(sorter, example('sorter'), 180, startAt(100), seed);
    assert.deepEqual(texts(machine), [], `seed ${seed}`);
    assert.ok(machine.stats['tall boxes in the side bin'] >= 15, JSON.stringify(machine.stats));
    assert.ok(machine.stats['short boxes at the end'] >= 15, JSON.stringify(machine.stats));
  }
});

test('sorter: nothing moves until Start, and Stop halts the belt', async () => {
  const idle = await simulate(sorter, example('sorter'), 20);
  assert.equal(idle.machine.boxes.length, 0);
  const stopped = await simulate(sorter, example('sorter'), 20, (ms, m) => {
    if (ms === 100) m.press('start');
    if (ms === 10000) m.press('stop');
  });
  assert.equal(stopped.machine.belt, false);
});

test('sorter: a program that never pushes is caught', async () => {
  const lazy = `PROGRAM p VAR belt AT %QX0.0 : BOOL; END_VAR belt := TRUE; END_PROGRAM`;
  const { machine } = await simulate(sorter, lazy, 40);
  assert.deepEqual(texts(machine), ['a tall box went off the end of the belt']);
});

test('sorter: a pusher left out is caught', async () => {
  const stuck = `PROGRAM p VAR belt AT %QX0.0 : BOOL; pusher AT %QX0.1 : BOOL; END_VAR belt := TRUE; pusher := TRUE; END_PROGRAM`;
  const { machine } = await simulate(sorter, stuck, 30);
  assert.ok(texts(machine).includes('a box ran into the pusher while it was out'), texts(machine).join('; '));
});

test('the same seed gives the same run', async () => {
  const a = await simulate(sorter, example('sorter'), 30, startAt(100), 7);
  const b = await simulate(sorter, example('sorter'), 30, startAt(100), 7);
  assert.deepEqual(a.machine.boxes, b.machine.boxes);
  assert.deepEqual(a.machine.stats, b.machine.stats);
});

// ------------------------------------------------------------------ crossing

test('traffic: the example serves cars and people safely', async () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const press = (ms, m) => { if (ms % 17000 === 3000) m.press('walk'); };
    const { machine } = await simulate(traffic, example('traffic'), 240, press, seed);
    assert.deepEqual(texts(machine), [], `seed ${seed}`);
    assert.ok(machine.stats['cars through'] > 40, JSON.stringify(machine.stats));
    assert.ok(machine.stats['people across'] >= 8, JSON.stringify(machine.stats));
  }
});

test('traffic: green for both is caught', async () => {
  const bad = `PROGRAM p VAR g AT %QX0.2 : BOOL; w AT %QX0.4 : BOOL; END_VAR g := TRUE; w := TRUE; END_PROGRAM`;
  const { machine } = await simulate(traffic, bad, 10);
  assert.ok(texts(machine).includes('cars and people were given the road at the same time'));
});

test('traffic: lamps left dark, and people left waiting, are caught', async () => {
  const off = `PROGRAM p VAR x : BOOL; END_VAR x := FALSE; END_PROGRAM`;
  const { machine } = await simulate(traffic, off, 80);
  assert.ok(texts(machine).includes('the road lamps are all off'));
  assert.ok(texts(machine).includes('someone waited more than 40 seconds to cross'));
});

// ------------------------------------------------------------------ tank

test('tank: the example settles at the setpoint and follows changes', async () => {
  const levels = {};
  const script = (ms, m) => {
    if (ms === 60000) { levels.first = m.level; m.set('setpoint', 700); }
    if (ms === 120000) { levels.second = m.level; m.set('demand', 45); }
    if (ms === 180000) { levels.third = m.level; m.set('setpoint', 250); m.set('demand', 10); }
  };
  const { machine } = await simulate(tank, example('tank'), 260, script);
  assert.deepEqual(texts(machine), []);
  assert.ok(Math.abs(levels.first - 500) < 10, `${levels.first}`);
  assert.ok(Math.abs(levels.second - 700) < 10, `${levels.second}`);
  assert.ok(Math.abs(levels.third - 700) < 10, `${levels.third}`);
  assert.ok(Math.abs(machine.level - 250) < 10, `${machine.level}`);
});

test('tank: a valve stuck open overflows, a closed one runs dry', async () => {
  const open = await simulate(tank, `PROGRAM p VAR v AT %QW2 : INT; END_VAR v := 1000; END_PROGRAM`, 60);
  assert.ok(texts(open.machine).includes('the tank overflowed'));
  assert.ok(texts(open.machine).includes('the level passed 920 with the alarm lamp off'));
  const shut = await simulate(tank, `PROGRAM p VAR v AT %QW2 : INT; END_VAR v := 0; END_PROGRAM`, 60);
  assert.deepEqual(texts(shut.machine), ['the tank ran empty']);
});

// ------------------------------------------------------------------ lift

test('lift: the example answers every call safely', async () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const script = (ms, m) => { if (ms % 23000 === 11000) { m.press('call0'); m.press('call2'); } };
    const { machine } = await simulate(lift, example('lift'), 300, script, seed);
    assert.deepEqual(texts(machine), [], `seed ${seed}`);
    assert.ok(machine.stats['calls served'] >= 30, JSON.stringify(machine.stats));
  }
});

test('lift: one call takes the car there and opens the door', async () => {
  let opened = false;
  const { plc } = await simulate(lift, example('lift'), 20, (ms, m) => {
    m.set('visitors', false);
    if (ms === 500) m.press('call2');
    if (m.door === 1 && m.floor() === 2) opened = true;
  });
  assert.ok(opened);
  assert.equal(plc.read('Lift.state'), 'Idle');
});

test('lift: moving with the door open, and both directions at once, are caught', async () => {
  const bad = `PROGRAM p VAR u AT %QX0.0 : BOOL; o AT %QX0.2 : BOOL; t : TON; d AT %QX0.1 : BOOL; END_VAR
    o := TRUE; t(IN := TRUE, PT := T#500ms); u := t.Q; t(IN := TRUE); d := FALSE; END_PROGRAM`;
  const moved = await simulate(lift, bad, 10);
  assert.ok(texts(moved.machine).includes('the lift moved with its door open'));
  assert.ok(texts(moved.machine).includes('the door was opened between floors'));
  assert.ok(texts(moved.machine).includes('the lift ran past the end of the shaft'));
  const both = await simulate(lift, `PROGRAM p VAR u AT %QX0.0 : BOOL; d AT %QX0.1 : BOOL; END_VAR u := TRUE; d := TRUE; END_PROGRAM`, 1);
  assert.ok(texts(both.machine).includes('the motor was told to go up and down at once'));
});

// ------------------------------------------------------------------ cylinders

test('cylinders: the example repeats the sequence without a wrong move', async () => {
  const { plc, machine } = await simulate(cylinders, example('cylinders'), 60, (ms, m) => m.set('auto', true));
  assert.deepEqual(texts(machine), []);
  assert.ok(machine.stats['parts stamped'] >= 25, JSON.stringify(machine.stats));
  assert.equal(plc.read('ClampAndStamp.parts.CV'), machine.stats['parts stamped']);
});

test('cylinders: Start gives exactly one cycle', async () => {
  const { machine } = await simulate(cylinders, example('cylinders'), 20, startAt(1000));
  assert.equal(machine.stats['parts stamped'], 1);
});

test('cylinders: moving both at once is caught', async () => {
  const bad = `PROGRAM p VAR a AT %QX0.0 : BOOL; b AT %QX0.2 : BOOL; END_VAR a := TRUE; b := TRUE; END_PROGRAM`;
  const { machine } = await simulate(cylinders, bad, 5);
  assert.ok(texts(machine).includes('the stamp came down on a part that was not clamped'));
  assert.ok(texts(machine).includes('B+ started before the last movement had finished'));
});
