// Corners of the language: constants, type starting values, calls inside
// expressions and indexes. Each began as a fault found in review.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, compile } from '../src/compiler/index.js';
import { build, load, run, prog } from './helpers.js';

const errorsOf = (src) => analyse(src).diagnostics.filter((d) => d.severity === 'error').map((d) => d.message);

// ---- constants

test('a bit of a constant is read from the constant', async () => {
  const src = 'VAR_GLOBAL CONSTANT g : BYTE := 16#FF; END_VAR\nPROGRAM p VAR CONSTANT mask : WORD := 16#00FF; END_VAR VAR a, b, c, d : BOOL; END_VAR VAR_EXTERNAL CONSTANT g : BYTE; END_VAR\na := mask.0; b := mask.1; c := mask.8; d := g.0; END_PROGRAM';
  assert.deepEqual(await run(src, ['a', 'b', 'c', 'd']), { a: true, b: true, c: false, d: true });
});

test('array and structure constants work inside a function block', async () => {
  const src = `TYPE S : STRUCT a, b : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK f
VAR CONSTANT t : ARRAY[0..3] OF INT := [10, 20, 30, 40]; s : S := (a := 5, b := 6); END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR i : INT := 2; END_VAR
o := t[i] + s.b;
END_FUNCTION_BLOCK
PROGRAM p VAR before : INT := 111; x : f; after : ARRAY[0..9] OF INT; r : INT; END_VAR
x(); r := x.o;
END_PROGRAM`;
  const plc = await load(src);
  plc.scan(10);
  assert.equal(plc.read('p.r'), 36);
  assert.equal(plc.read('p.before'), 111);
  assert.deepEqual(plc.read('p.after'), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
});

test('a VAR_TEMP CONSTANT in a block leaves other variables alone', async () => {
  const src = `FUNCTION_BLOCK f VAR_TEMP CONSTANT k : INT := 9; END_VAR VAR_OUTPUT o : INT; END_VAR o := k; END_FUNCTION_BLOCK
PROGRAM p VAR x : f; i, sum, r : INT; a : ARRAY[0..99] OF INT; END_VAR
x(); r := x.o; sum := 0; FOR i := 0 TO 99 DO sum := sum + a[i]; END_FOR;
END_PROGRAM`;
  assert.deepEqual(await run(src, ['r', 'sum']), { r: 9, sum: 0 });
});

test('a local constant can size an array and start a variable', async () => {
  const src = `FUNCTION_BLOCK f VAR CONSTANT N : INT := 3; END_VAR VAR a : ARRAY[1..N] OF INT; END_VAR VAR_OUTPUT o : INT := N; END_VAR a[N] := N; o := a[3] + o; END_FUNCTION_BLOCK
PROGRAM p VAR CONSTANT N : INT := 4; M : INT := N * 2; END_VAR VAR a : ARRAY[1..N] OF INT; x : INT := M; y : f; r : INT; END_VAR
a[N] := 1; y(); r := a[4] + x + y.o;
END_PROGRAM`;
  assert.deepEqual(await run(src, ['r']), { r: 1 + 8 + 6 });
});

test('CONSTANT is not accepted on the inputs and outputs of a block', () => {
  for (const section of ['VAR_INPUT', 'VAR_OUTPUT', 'VAR_IN_OUT']) {
    const src = `FUNCTION_BLOCK f ${section} CONSTANT t : ARRAY[0..1] OF INT; END_VAR END_FUNCTION_BLOCK\n` + prog('x : f;', 'x();');
    assert.match(errorsOf(src)[0] ?? '', /CONSTANT/, section);
  }
});

// ---- starting values that belong to a type

test('an enumeration with a starting value is still that enumeration', async () => {
  const src = 'TYPE Color : (Red, Green, Blue) := Green; END_TYPE\n' + prog('c : Color; a : BOOL; d : Color := Blue;', 'a := c = Green; c := d;');
  const plc = await load(src);
  assert.equal(plc.read('p.c'), 'Green');
  plc.scan(10);
  assert.equal(plc.read('p.a'), true);
  assert.equal(plc.read('p.c'), 'Blue');
});

test('an alias with a starting value behaves as the type it names, and starts there', async () => {
  const src = `TYPE Percent : INT := 50; Gain : REAL := 1.5; Wrap : Percent; S : STRUCT g : Gain; p : Percent; END_STRUCT; END_TYPE
${prog('x : Percent; w : Wrap; y : INT; s : S; a : ARRAY[1..2] OF Gain; z : Percent := 7;', 'y := x + w;')}`;
  const plc = await load(src);
  plc.scan(10);
  assert.equal(plc.read('p.y'), 100);
  assert.equal(plc.read('p.s.g'), 1.5);
  assert.equal(plc.read('p.s.p'), 50);
  assert.equal(plc.read('p.a[2]'), 1.5);
  assert.equal(plc.read('p.z'), 7);
});

test('a starting value given on a variable is added to the one given on its type', async () => {
  const src = `TYPE S : STRUCT a, b : INT; END_STRUCT; Q : S := (a := 7); R : ARRAY[1..3] OF INT := [1, 2, 3]; END_TYPE
${prog('x : Q := (b := 2); y : R := [9]; r : INT;', 'r := x.a * 100 + x.b * 10 + y[1] + y[3];')}`;
  // MATIEC agrees: a structure keeps the fields not mentioned, while a list for
  // an array replaces the type's list and leaves the rest at the element's own.
  assert.deepEqual(await run(src, ['r']), { r: 729 });
});

// ---- statements and calls

test('a structure picked by SEL can be assigned, and on its own line is refused clearly', () => {
  const src = 'TYPE S : STRUCT a : INT; END_STRUCT; END_TYPE\n' + prog('x, y : S;', 'SEL(TRUE, x, y);');
  assert.doesNotThrow(() => compile(src));
  assert.equal(errorsOf(src).length, 1);
  assert.match(errorsOf(src)[0], /has no effect/);
  const assign = 'TYPE S : STRUCT a : INT; END_STRUCT; END_TYPE\n' + prog('x, y, z : S;', 'z := SEL(TRUE, x, y);');
  assert.equal(errorsOf(assign).length, 1);
  assert.match(errorsOf(assign)[0], /SEL cannot choose between structures or arrays/);
});

test('an output written to an indexed place keeps the value of the outer call', async () => {
  const src = `FUNCTION f : INT VAR_INPUT v : INT; END_VAR VAR_OUTPUT o : INT; END_VAR o := v; f := 0; END_FUNCTION
${prog('a : ARRAY[0..1] OF INT; d, r : INT;', 'r := f(v := 5, o => a[f(v := 1, o => d)]);')}`;
  const plc = await load(src);
  plc.scan(10);
  assert.equal(plc.read('p.a[0]'), 5);
});

test('arguments are taken in order, arrays as well as numbers', async () => {
  const src = `FUNCTION g : INT VAR_IN_OUT a : ARRAY[1..3] OF INT; END_VAR a[1] := a[1] + 100; g := 0; END_FUNCTION
FUNCTION f : INT VAR_INPUT v : ARRAY[1..3] OF INT; n : INT; END_VAR f := v[1]; END_FUNCTION
${prog('a : ARRAY[1..3] OF INT := [1, 2, 3]; r : INT;', 'r := f(v := a, n := g(a := a));')}`;
  assert.deepEqual(await run(src, ['r']), { r: 1 });
});

test('MUX inputs named by number are chosen by that number, and a gap is refused', async () => {
  assert.deepEqual(await run(prog('r : INT;', 'r := MUX(K := 2, IN0 := 10, IN2 := 30, IN1 := 20);'), ['r']), { r: 30 });
  assert.match(errorsOf(prog('r : INT;', 'r := MUX(K := 0, IN0 := 10, IN7 := 30);'))[0], /IN1/);
});

// ---- indexes

test('an index too large for 32 bits or unsigned is caught and reported as written', async () => {
  for (const [type, index] of [['UDINT', '4294967295'], ['UDINT', '3000000000'], ['LINT', '4294967296'], ['ULINT', '18446744073709551615']]) {
    const plc = await load(prog(`a : ARRAY[-1..1] OF INT; i : ${type} := ${index};`, 'a[i] := 1;'));
    assert.throws(() => plc.scan(10), new RegExp(`index ${index} is outside -1\\.\\.1`), `${type} ${index}`);
  }
});

test('a fault in an ELSIF condition names the line of that condition', async () => {
  const plc = await load('PROGRAM p\nVAR x, a, z : INT; END_VAR\nIF x > 5 THEN\n  a := 1;\nELSIF 10 / z > 1 THEN\n  a := 3;\nEND_IF;\nEND_PROGRAM');
  assert.throws(() => plc.scan(10), /\(line 5, in p\)/);
});

// ---- names

test('a variable may be called time or max without upsetting the library', async () => {
  const src = 'VAR_GLOBAL time : INT; END_VAR\n' + prog('max : INT := 4; r : INT;', 'time := 3; r := MAX(max, 1) + time;');
  assert.deepEqual(errorsOf(src), []);
  assert.deepEqual(await run(src, ['r']), { r: 7 });
});

test('a number too big for REAL is refused', () => {
  assert.match(errorsOf(prog('r : REAL;', 'r := 1.0E999;'))[0], /too large/);
  assert.match(errorsOf(prog('r : REAL;', 'r := 1.0E39;'))[0], /does not fit in REAL/);
  assert.deepEqual(errorsOf(prog('r : LREAL;', 'r := 1.0E39;')), []);
});
