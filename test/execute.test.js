// What compiled programs compute. Expected values are worked out by hand from
// the language rules, not taken from the compiler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build, load, prog, run } from './helpers.js';

const expect = async (vars, body, wanted, scans) => assert.deepEqual(await run(prog(vars, body), Object.keys(wanted), scans), wanted);

test('emits a module that WebAssembly accepts', () => {
  const { wasm } = build(prog('x : INT;', 'x := x + 1;'));
  assert.ok(WebAssembly.validate(wasm));
});

test('integer arithmetic and precedence', () => expect('a, b, c, d, e : DINT;', `
  a := 2 + 3 * 4;
  b := (2 + 3) * 4;
  c := -7 / 2;
  d := -7 MOD 2;
  e := 10 MOD 0;`, { a: 14, b: 20, c: -3, d: -1, e: 0 }));

test('each width wraps at every step', () => expect('s : SINT := 127; i : INT := 32767; u : UINT; us : USINT := 250; q : INT; d : DINT := 2147483647; l : LINT := 9223372036854775807;', `
  s := s + SINT#1;
  i := i + 1;
  u := u - 1;
  us := us + 10;
  q := (INT#30000 + INT#30000) / 2;
  d := d + 1;
  l := l + 1;`, { s: -128, i: -32768, u: 65535, us: 4, q: -2768, d: -2147483648, l: -9223372036854775808n }));

test('the smallest DINT divided by -1 wraps instead of trapping', () => expect('a : DINT := -2147483648; b : DINT := -1; q, r : DINT; la : LINT := -9223372036854775808; lq : LINT;', `
  q := a / b; r := a MOD b; lq := la / LINT#-1;`, { q: -2147483648, r: 0, lq: -9223372036854775808n }));

test('unsigned comparison and division', () => expect('a : UDINT := 4000000000; b : UDINT := 3; q : UDINT; gt : BOOL;', `
  q := a / b; gt := a > b;`, { q: 1333333333, gt: true }));

test('REAL to integer rounds half to even, TRUNC cuts', () => expect('a, b, c, d, e, f : INT;', `
  a := REAL_TO_INT(2.5); b := REAL_TO_INT(3.5); c := REAL_TO_INT(-2.5);
  d := REAL_TO_INT(-2.6); e := TRUNC(-2.7); f := REAL_TO_INT(1.0E9);`, { a: 2, b: 4, c: -2, d: -3, e: -2, f: 32767 }));

test('REAL and LREAL arithmetic', async () => {
  const v = await run(prog('r : REAL; l : LREAL; p : REAL; big : BOOL;', `
    r := 1.0 / 3.0; l := 1.0 / 3.0; p := 2.0 ** 10; big := r > 0.3;`), ['r', 'l', 'p', 'big']);
  assert.equal(v.r, Math.fround(1 / 3));
  assert.equal(v.l, 1 / 3);
  assert.equal(v.p, 1024);
  assert.equal(v.big, true);
});

test('BOOL and bit string logic', () => expect('a : BOOL := TRUE; b, c, d : BOOL; w : WORD := 16#F0F0; x, y : WORD; bit : BOOL; n : BYTE := 0;', `
  b := NOT a; c := a XOR a; d := a AND NOT b OR FALSE;
  x := w AND 16#FF00 OR 16#000F; y := NOT w;
  bit := w.4;
  n.7 := TRUE; n.0 := TRUE;`, { a: true, b: false, c: false, d: true, x: 0xF00F, y: 0x0F0F, bit: true, n: 0x81 }));

test('shifts and rotates stay inside their width', () => expect('a, b, c, d : BYTE; e : DWORD;', `
  a := SHL(BYTE#16#81, 1); b := SHR(BYTE#16#81, 1);
  c := ROL(BYTE#16#81, 1); d := ROR(BYTE#16#81, 1);
  e := SHL(DWORD#1, 40);`, { a: 0x02, b: 0x40, c: 0x03, d: 0xC0, e: 0 }));

test('selection functions', () => expect('a, b, c, d, e : INT; r : REAL;', `
  a := MIN(5, 2, 9); b := MAX(5, 2, 9); c := LIMIT(0, 120, 100);
  d := SEL(TRUE, 10, 20); e := MUX(2, 7, 8, 9); r := ABS(-1.5);`, { a: 2, b: 9, c: 100, d: 20, e: 9, r: 1.5 }));

test('IF, CASE with ranges and lists', () => expect('i : INT; small, odd, other, count : INT;', `
  i := i + 1;
  CASE i OF
    1..3: small := small + 1;
    5, 7: odd := odd + 1;
  ELSE other := other + 1;
  END_CASE;
  IF i > 6 THEN count := 3; ELSIF i > 3 THEN count := 2; ELSE count := 1; END_IF;`, { i: 8, small: 3, odd: 2, other: 3, count: 3 }, 8));

test('FOR with steps, EXIT, CONTINUE and the final counter value', () => expect('i, sum, down, skip, last : INT; u : UINT;', `
  FOR i := 1 TO 10 DO sum := sum + i; END_FOR;
  last := i;
  FOR i := 10 TO 1 BY -3 DO down := down * 100 + i; IF down > 1000 THEN EXIT; END_IF; END_FOR;
  FOR i := 1 TO 6 DO IF i MOD 2 = 0 THEN CONTINUE; END_IF; skip := skip + i; END_FOR;
  FOR u := 3 TO 0 BY -1 DO END_FOR;`, { sum: 55, last: 11, down: 1007, skip: 9 }));

test('FOR stops at the end of its type instead of wrapping for ever', () => expect('i : SINT; n : DINT; u : USINT; m : DINT;', `
  FOR i := 120 TO 127 DO n := n + 1; END_FOR;
  FOR u := 2 TO 0 BY -1 DO m := m + 1; END_FOR;`, { n: 8, m: 3 }));

test('WHILE and REPEAT', () => expect('a, b : INT;', `
  WHILE a < 5 DO a := a + 1; END_WHILE;
  REPEAT b := b + 2; UNTIL b > 6 END_REPEAT;`, { a: 5, b: 8 }));

test('arrays, structures, enumerations and whole-value copies', async () => {
  const src = `
TYPE Colour : (Red, Amber, Green);
  Point : STRUCT x : INT; y : INT := 5; END_STRUCT;
  Grid : ARRAY[0..2, 1..3] OF INT;
END_TYPE
PROGRAM p
VAR
  g : Grid; a : ARRAY[-2..2] OF INT := [1, 2, 3(7)]; b : ARRAY[-2..2] OF INT;
  pts : ARRAY[1..3] OF Point := [(x := 1), (x := 2, y := 9)];
  q : Point; c : Colour := Amber; i, j, total : INT; nested : ARRAY[1..2] OF ARRAY[1..2] OF INT := [[1,2],[3,4]];
END_VAR
FOR i := 0 TO 2 DO FOR j := 1 TO 3 DO g[i, j] := i * 10 + j; END_FOR; END_FOR;
FOR i := -2 TO 2 DO total := total + a[i]; END_FOR;
b := a; q := pts[2];
pts[3] := q; pts[3].x := pts[3].x + nested[2][1];
IF c = Colour#Amber THEN c := Green; END_IF;
END_PROGRAM`;
  const v = await run(src, ['total', 'g', 'b', 'q', 'pts', 'c']);
  assert.equal(v.total, 1 + 2 + 7 * 3);
  assert.deepEqual(v.g, [[1, 2, 3], [11, 12, 13], [21, 22, 23]]);
  assert.deepEqual(v.b, [1, 2, 7, 7, 7]);
  assert.deepEqual(v.q, { x: 2, y: 9 });
  assert.deepEqual(v.pts, [{ x: 1, y: 5 }, { x: 2, y: 9 }, { x: 5, y: 9 }]);
  assert.equal(v.c, 'Green');
});

test('functions: locals start fresh, defaults, VAR_IN_OUT, outputs, nesting', async () => {
  const src = `
FUNCTION Acc : INT
VAR_INPUT n : INT; step : INT := 1; END_VAR
VAR total : INT; i : INT; END_VAR
FOR i := 1 TO n DO total := total + step; END_FOR;
Acc := total;
END_FUNCTION
FUNCTION Swap : BOOL
VAR_IN_OUT a, b : INT; END_VAR
VAR t : INT; END_VAR
t := a; a := b; b := t; Swap := TRUE;
END_FUNCTION
FUNCTION Div2 : INT
VAR_INPUT n : INT; END_VAR
VAR_OUTPUT rem : INT; END_VAR
rem := n MOD 2; Div2 := n / 2;
END_FUNCTION
FUNCTION Sum : DINT
VAR_INPUT v : ARRAY[1..4] OF DINT; END_VAR
VAR i : INT; END_VAR
FOR i := 1 TO 4 DO Sum := Sum + v[i]; v[i] := 0; END_FOR;
END_FUNCTION
PROGRAM p
VAR a, b, c, d, r, m : INT; x : INT := 1; y : INT := 2; ok : BOOL; v : ARRAY[1..4] OF DINT := [1,2,3,4]; s : DINT; END_VAR
a := Acc(5);
b := Acc(n := 5, step := 3);
c := Acc(Acc(3), Acc(2));
ok := Swap(x, y);
d := Div2(9, rem => r);
m := Div2(Div2(20));
s := Sum(v);
END_PROGRAM`;
  const out = await run(src, ['a', 'b', 'c', 'x', 'y', 'd', 'r', 'm', 's', 'v'], 2);
  assert.deepEqual(out, { a: 5, b: 15, c: 6, x: 1, y: 2, d: 4, r: 1, m: 5, s: 10, v: [1, 2, 3, 4] });
});

test('function blocks keep state per instance', async () => {
  const src = `
FUNCTION_BLOCK Counter
VAR_INPUT up : BOOL; limit : INT := 100; END_VAR
VAR_OUTPUT n : INT; full : BOOL; END_VAR
VAR_IN_OUT total : DINT; END_VAR
VAR prev : BOOL; END_VAR
VAR_TEMP t : INT; END_VAR
t := t + 1;
IF up AND NOT prev AND n < limit THEN n := n + t; total := total + 1; END_IF;
prev := up;
full := n >= limit;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Pair
VAR_INPUT pulse : BOOL; END_VAR
VAR_OUTPUT sum : INT; END_VAR
VAR c : ARRAY[1..2] OF Counter; all : DINT; i : INT; END_VAR
FOR i := 1 TO 2 DO c[i](up := pulse, total := all); END_FOR;
sum := c[1].n + c[2].n;
END_FUNCTION_BLOCK
PROGRAM p
VAR a : Counter := (limit := 2); b : Pair; tick : BOOL; t1, t2 : DINT; got : INT; notFull : BOOL; END_VAR
tick := NOT tick;
a(up := tick, total := t1, n => got, NOT full => notFull);
b(pulse := tick);
t2 := t2 + a.n;
END_PROGRAM`;
  const out = await run(src, ['a.n', 'a.full', 'got', 'notFull', 't1', 'b.sum', 'b.all'].map((n) => n), 8);
  assert.deepEqual(out, { 'a.n': 2, 'a.full': true, got: 2, notFull: false, t1: 2, 'b.sum': 8, 'b.all': 8 });
});

test('globals are shared', async () => {
  const src = `
VAR_GLOBAL shared : INT := 10; END_VAR
FUNCTION_BLOCK Bump
shared := shared + 1;
END_FUNCTION_BLOCK
PROGRAM first VAR b : Bump; END_VAR b(); END_PROGRAM
PROGRAM second VAR_EXTERNAL shared : INT; END_VAR VAR seen : INT; END_VAR seen := shared; END_PROGRAM`;
  const plc = await load(src);
  plc.scan(10);
  plc.scan(10);
  assert.equal(plc.read('shared'), 12);
  assert.equal(plc.read('second.seen'), 12);
});

test('direct addresses overlap the way a PLC lays them out', async () => {
  const src = prog('i0 AT %IX0.0 : BOOL; i9 AT %IX1.1 : BOOL; w AT %IW0 : WORD; q AT %QX0.3 : BOOL; qb AT %QB0 : BYTE; m AT %MD1 : DINT; seen : WORD; copy : BYTE;', `
    seen := w; q := i0 AND i9; %QX0.0 := TRUE; copy := qb; m := 7;`);
  const plc = await load(src);
  plc.writeDirect('%IX0.0', true);
  plc.writeDirect('%IX1.1', true);
  plc.scan(10);
  assert.equal(plc.read('p.seen'), 0x0201);
  assert.equal(plc.readDirect('%QB0'), 0x09);
  assert.equal(plc.read('p.copy'), 0x09);
  assert.equal(plc.readDirect('%MD1'), 7);
  assert.equal(plc.readDirect('%MB4'), 7);
});

test('TIME arithmetic and conversions', () => expect('t : TIME := T#1m; a, b, c : TIME; ms : DINT; long : BOOL; half : TIME;', `
  a := t + T#500ms; b := a - T#1s; c := b * 2; half := t / 4; ms := TIME_TO_DINT(c); long := c > T#1m;`,
  { a: 60500, b: 59500, c: 119000, half: 15000, ms: 119000, long: true }));

test('faults name the line and stop the program', async () => {
  const cases = [
    [prog('a, b : INT;', 'a := 1 / b;'), /division by zero.*line 5/i],
    [prog('v : ARRAY[1..3] OF INT; i : INT := 4;', 'v[i] := 1;'), /index 4 is outside 1\.\.3.*line 5/i],
    [prog('v : ARRAY[1..3] OF INT; i : LINT := 4294967297;', 'v[i] := 1;'), /outside 1\.\.3/i],
    [prog('a : INT;', 'WHILE TRUE DO a := a + 1; END_WHILE;'), /watchdog.*line 5/i],
    [prog('a, b, c : LINT;', 'c := a MOD b;\nc := a / b;'), /division by zero.*line 6/i],
  ];
  for (const [src, message] of cases) {
    const plc = await load(src);
    assert.throws(() => plc.scan(10), message);
  }
});

test('AND_THEN and OR_ELSE guard, AND evaluates both sides', async () => {
  const guarded = prog('v : ARRAY[1..3] OF INT; i : INT := 4; a : BOOL; b : BOOL;', 'a := i <= 3 AND_THEN v[i] > 0; b := i > 3 OR_ELSE v[i] > 0;');
  assert.deepEqual(await run(guarded, ['a', 'b']), { a: false, b: true });
  const plain = await load(prog('v : ARRAY[1..3] OF INT; i : INT := 4; a : BOOL;', 'a := i <= 3 AND v[i] > 0;'));
  assert.throws(() => plain.scan(10), /outside/);
});

test('RETURN leaves a function, a block and a program', () => expect('a, b : INT;', `
  a := 1;
  IF a = 1 THEN RETURN; END_IF;
  b := 1;`, { a: 1, b: 0 }));

test('a bit of a variable can be written as x.3 or x.%X3', async () => {
  await expect('w : WORD := 16#0008; a, b : BOOL;', 'a := w.%X3; b := w.3; w.%X0 := TRUE;', { a: true, b: true, w: 9 });
});
