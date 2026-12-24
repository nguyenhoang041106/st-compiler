// Error messages: every case states the code, the position and a phrase that must
// appear, so a change that makes a message vaguer or moves it fails here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, formatDiagnostic } from '../src/compiler/index.js';

const prog = (vars, body) => `PROGRAM p\nVAR\n${vars}\nEND_VAR\n${body}\nEND_PROGRAM\n`;

function first(src) {
  const { diagnostics } = analyse(src);
  const errors = diagnostics.filter((d) => d.severity === 'error');
  assert.ok(errors.length > 0, 'expected an error, got none');
  return errors[0];
}

// [name, source, code, line, col, phrase]
const cases = [
  ['= used to assign', prog('x : INT;', 'x = 1;'), 'E-ASSIGN-EQ', 5, 3, ":="],
  ['== used to compare', prog('x : INT;', 'IF x == 1 THEN x := 2; END_IF;'), 'E-OPERATOR', 5, 6, "'='"],
  ['!= used', prog('x : INT;', 'IF x != 1 THEN x := 2; END_IF;'), 'E-OPERATOR', 5, 6, "<>"],
  ['&& used', prog('a, b : BOOL;', 'a := a && b;'), 'E-OPERATOR', 5, 8, 'AND'],
  ['missing semicolon', prog('x : INT;', 'x := 1\nx := 2;'), 'E-SEMI', 5, 7, "';'"],
  ['missing THEN', prog('x : INT;', 'IF x = 1 x := 2; END_IF;'), 'E-EXPECT', 5, 10, 'THEN'],
  ['missing END_IF', prog('x : INT;', 'IF x = 1 THEN x := 2;'), 'E-EXPECT', 6, 1, 'END_IF'],
  ['missing DO', prog('x : INT;', 'WHILE x < 3 x := x + 1; END_WHILE;'), 'E-EXPECT', 5, 13, 'DO'],
  ['unclosed comment', prog('x : INT;', '(* never closed\nx := 1;'), 'E-COMMENT', 5, 1, 'comment'],
  ['unknown name suggests', prog('Count : INT;', 'Cuont := 1;'), 'E-UNDECLARED', 5, 1, "'Count'"],
  ['REAL into INT', prog('x : INT; r : REAL;', 'x := r * 2.5;'), 'E-TYPE', 5, 6, 'REAL_TO_INT'],
  ['INT into BOOL', prog('b : BOOL; x : INT;', 'b := x;'), 'E-TYPE', 5, 6, 'BOOL'],
  ['BOOL in arithmetic', prog('b : BOOL; x : INT;', 'x := x + b;'), 'E-TYPE', 5, 6, 'BOOL'],
  ['non-BOOL condition', prog('x : INT;', 'IF x THEN x := 1; END_IF;'), 'E-COND', 5, 4, 'BOOL'],
  ['arithmetic on WORD', prog('w : WORD;', 'w := w + w;'), 'E-TYPE', 5, 6, 'bit'],
  ['literal does not fit', prog('s : SINT;', 's := 200;'), 'E-RANGE', 5, 6, '-128'],
  ['mixing signed and unsigned', prog('a : DINT; u : UDINT; l : BOOL;', 'l := a < u;'), 'E-TYPE', 5, 6, 'UDINT'],
  ['assign constant', 'PROGRAM p\nVAR CONSTANT k : INT := 1; END_VAR\nk := 2;\nEND_PROGRAM', 'E-CONST', 3, 1, 'CONSTANT'],
  ['write an input address', prog('i AT %IX0.0 : BOOL;', 'i := TRUE;'), 'E-CONST', 5, 1, 'input'],
  ['duplicate variable', prog('x : INT; X : BOOL;', ''), 'E-DUPLICATE', 3, 10, 'twice'],
  ['reserved word as name', prog('if : INT;', ''), 'E-RESERVED', 3, 1, "'if'"],
  ['unknown type', prog('x : INTEGER;', ''), 'E-UNKNOWN-TYPE', 3, 5, 'INT'],
  ['calling a block type', prog('', 'TON(IN := TRUE);'), 'E-FB-TYPE', 5, 1, 'declare'],
  ['wrong parameter name', prog('t : TON;', 't(IM := TRUE);'), 'E-PARAM', 5, 3, "'IN'"],
  ['unknown member', prog('t : TON; b : BOOL;', 'b := t.QQ;'), 'E-MEMBER', 5, 8, 'QQ'],
  ['internal member', prog('t : TON; b : BOOL;', 'b := t.running;'), 'E-MEMBER', 5, 8, 'internal'],
  ['too many arguments', prog('r : REAL;', 'r := SQRT(1.0, 2.0);'), 'E-ARGS', 5, 6, 'SQRT'],
  ['EXIT outside a loop', prog('', 'EXIT;'), 'E-EXIT', 5, 1, 'loop'],
  ['duplicate CASE label', prog('x : INT;', 'CASE x OF 1: x := 2; 1: x := 3; END_CASE;'), 'E-CASE', 5, 22, '1'],
  ['REAL FOR counter', prog('r : REAL;', 'FOR r := 1 TO 3 DO ; END_FOR;'), 'E-FOR', 5, 5, 'integer'],
  ['constant index out of range', prog('a : ARRAY[1..3] OF INT;', 'a[4] := 0;'), 'E-BOUNDS', 5, 3, '1..3'],
  ['wrong index count', prog('a : ARRAY[1..3, 1..2] OF INT;', 'a[1] := 0;'), 'E-BOUNDS', 5, 1, '2'],
  ['recursion', 'FUNCTION f : INT\nVAR_INPUT n : INT; END_VAR\nf := f(n - 1);\nEND_FUNCTION\nPROGRAM p\nEND_PROGRAM', 'E-RECURSION', 3, 6, 'f'],
  ['block containing itself', 'FUNCTION_BLOCK A\nVAR inner : A; END_VAR\nEND_FUNCTION_BLOCK\nPROGRAM p\nEND_PROGRAM', 'E-RECURSION', 2, 13, 'itself'],
  ['no PROGRAM', 'FUNCTION_BLOCK A\nEND_FUNCTION_BLOCK\n', 'E-NO-PROGRAM', 1, 1, 'PROGRAM'],
  ['STRING is unsupported', prog("s : STRING;", ''), 'E-UNSUPPORTED', 3, 5, 'STRING'],
  ['missing VAR_IN_OUT', 'FUNCTION_BLOCK A\nVAR_IN_OUT v : INT; END_VAR\nv := 1;\nEND_FUNCTION_BLOCK\nPROGRAM p\nVAR a : A; END_VAR\na();\nEND_PROGRAM', 'E-INOUT', 7, 1, 'v'],
  ['constant divide by zero', prog('x : INT;', 'x := x / 0;'), 'E-DIV-ZERO', 5, 10, 'zero'],
];

for (const [name, src, code, line, col, phrase] of cases) {
  test(`error: ${name}`, () => {
    const d = first(src);
    assert.equal(d.code, code, d.message);
    assert.deepEqual([d.line, d.col], [line, col], d.message);
    const text = `${d.message} ${d.hint ?? ''}`;
    assert.ok(text.includes(phrase), `message should mention ${phrase}: ${text}`);
  });
}

test('several independent errors are all reported', () => {
  const { diagnostics } = analyse(prog('x : INT; b : BOOL;', 'x := TRUE;\ny := 1;\nb := 3;'));
  assert.deepEqual(diagnostics.filter((d) => d.severity === 'error').map((d) => d.line), [5, 6, 7]);
});

test('one syntax mistake does not cascade', () => {
  const { diagnostics } = analyse(prog('x : INT;', 'x := (1 + 2;\nx := 4;'));
  assert.equal(diagnostics.filter((d) => d.severity === 'error').length, 1);
});

test('a formatted message shows the line and marks the spot', () => {
  const src = prog('x : INT; r : REAL;', 'x := r;');
  const out = formatDiagnostic(src, first(src));
  assert.match(out, /line 5, column 6/);
  assert.match(out, /\n\s+5 \| x := r;\n\s+\|      \^\n/);
});

test('warnings: unused variable and CASE missing an enum value', () => {
  const src = 'TYPE S : (A, B, C); END_TYPE\nPROGRAM p\nVAR s : S; unused : INT; END_VAR\nCASE s OF A: s := B; B: s := C; END_CASE;\nEND_PROGRAM';
  const { diagnostics } = analyse(src);
  assert.equal(diagnostics.filter((d) => d.severity === 'error').length, 0);
  assert.deepEqual(diagnostics.map((d) => d.code).sort(), ['W-CASE', 'W-UNUSED']);
});

test('a correct program has no diagnostics', () => {
  const src = `
(* nested (* comment *) here *)
TYPE Mode : (Off, Auto); Point : STRUCT x, y : INT; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
FUNCTION Add : INT
VAR_INPUT a, b : INT; END_VAR
Add := a + b;
END_FUNCTION
PROGRAM Main
VAR
  mode : Mode := Mode#Auto;  // line comment
  pts : ARRAY[1..N] OF Point;
  t : TON; i : INT; ok : BOOL; d : TIME := T#1m2s500ms; w : WORD := 16#00FF;
END_VAR
VAR_EXTERNAL CONSTANT N : INT; END_VAR
FOR i := 1 TO N DO
  pts[i].x := Add(i, b := 2);
END_FOR;
t(IN := mode = Auto, PT := d);
ok := t.Q AND w.3;
END_PROGRAM`;
  assert.deepEqual(analyse(src).diagnostics, []);
});

// One mistake should give one message.
const errorsOf = (src) => analyse(src).diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.line}:${d.col} ${d.message}`);

const once = [
  ['a whole-number base for **', prog('x : INT;', 'x := 2 ** 3;'), ["5:6 '**' needs a REAL or LREAL base, not a whole number"]],
  ['an INT base for **', prog('x : INT;', 'x := x ** 2;'), ["5:6 '**' needs a REAL or LREAL base, not INT"]],
  ['a forgotten END_IF', prog('x : INT;', 'IF x = 0 THEN x := 1;'), ["6:1 missing 'END_IF' before 'END_PROGRAM'"]],
  ['two forgotten END_IFs', prog('x : INT;', 'IF x = 0 THEN IF x = 1 THEN x := 1;'), ["6:1 missing 'END_IF' before 'END_PROGRAM'"]],
  ['a forgotten END_WHILE inside an IF', prog('x : INT;', 'IF x = 0 THEN WHILE x < 3 DO x := x + 1; END_IF;'), ["5:42 missing 'END_WHILE' before 'END_IF'"]],
  ['a forgotten END_FOR', prog('x : INT;', 'FOR x := 1 TO 3 DO x := x;'), ["6:1 missing 'END_FOR' before 'END_PROGRAM'"]],
  ['a forgotten END_CASE', prog('x : INT;', 'CASE x OF 1: x := 2;'), ["6:1 missing 'END_CASE' before 'END_PROGRAM'"]],
  ['the wrong kind of END', 'PROGRAM p\nEND_FUNCTION\n', ["2:1 expected 'END_PROGRAM', found 'END_FUNCTION'"]],
];
for (const [name, source, expected] of once) {
  test(`one message for ${name}`, () => assert.deepEqual(errorsOf(source), expected));
}

// One mistake, one message. Each of these gave several, or a misleading one.
const single = [
  ['missing THEN', prog('x : INT;', 'IF x = 1 x := 2; END_IF;\nx := 3;'), 'E-EXPECT', 5, 'THEN'],
  ['missing THEN, body on the next lines', prog('x : INT;', 'IF x = 1\n  x := 2;\nELSE\n  x := 0;\nEND_IF;'), 'E-EXPECT', 6, 'THEN'],
  ['missing DO', prog('x : INT;', 'WHILE x < 3 x := x + 1; END_WHILE;'), 'E-EXPECT', 5, 'DO'],
  ['missing DO in FOR', prog('x, i : INT;', 'FOR i := 1 TO 3\n  x := i;\nEND_FOR;'), 'E-EXPECT', 6, 'DO'],
  ['missing OF', prog('x : INT;', 'CASE x\n  1: x := 2;\nEND_CASE;'), 'E-EXPECT', 6, 'OF'],
  ['CASE label without a colon', prog('x : INT;', 'CASE x OF\n  1 x := 2;\n  2: x := 3;\nEND_CASE;'), 'E-EXPECT', 6, "':'"],
  ['second CASE label without a colon', prog('x : INT;', 'CASE x OF\n  1: x := 2;\n  2 x := 3;\nEND_CASE;'), 'E-EXPECT', 7, "':'"],
  ['enumeration CASE label without a colon', 'TYPE C : (Red, Green); END_TYPE\n' + prog('c : C; x : INT;', 'CASE c OF\n  Red x := 2;\n  Green: x := 3;\nEND_CASE;'), 'E-EXPECT', 7, "':'"],
  ['missing END_VAR', 'PROGRAM p\nVAR\n  x : INT;\nIF x > 0 THEN x := 1; END_IF;\nEND_PROGRAM', 'E-EXPECT', 4, 'END_VAR'],
  ['missing END_VAR before an assignment', 'PROGRAM p\nVAR\n  x : INT;\nx := 1;\nEND_PROGRAM', 'E-EXPECT', 4, 'END_VAR'],
  ['a type keyword as a variable name', prog('step, type : INT;', 'step := 1;'), 'E-RESERVED', 3, "'type'"],
  ['unclosed brace comment', prog('x : INT;', '{ never closed\nx := 1;'), 'E-COMMENT', 5, '}'],
  ['= used to give a parameter', 'FUNCTION f : INT VAR_INPUT a : INT; END_VAR f := a; END_FUNCTION\n' + prog('x : INT;', 'x := f(a = 1);'), 'E-ASSIGN-EQ', 6, "a := "],
];

for (const [name, src, code, line, phrase] of single) {
  test(`one message only: ${name}`, () => {
    const errors = analyse(src).diagnostics.filter((d) => d.severity === 'error');
    assert.equal(errors.length, 1, errors.map((d) => `${d.line}: ${d.message}`).join(' | '));
    const [d] = errors;
    assert.deepEqual([d.code, d.line], [code, line], d.message);
    assert.ok(`${d.message} ${d.hint ?? ''}`.includes(phrase), d.message);
  });
}

test('a comparison is still a fine positional argument', () => {
  const src = 'FUNCTION f : BOOL VAR_INPUT a : BOOL; END_VAR f := a; END_FUNCTION\n' + prog('a : INT; x : BOOL;', 'x := f(a = 1);');
  assert.deepEqual(analyse(src).diagnostics.filter((d) => d.severity === 'error'), []);
});
