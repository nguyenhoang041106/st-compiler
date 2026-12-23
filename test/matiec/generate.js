// Random programs for the comparison with MATIEC. The same seed always gives the
// same program.
//
// One rule keeps the comparison fair: MATIEC's C code does INT, SINT and UINT
// arithmetic in 32 bits and narrows only when storing, so for those types each
// statement performs a single operation. DINT and wider expressions nest freely.

export function generate(seed) {
  let state = (seed * 2654435761) >>> 0 || 1;
  const rand = () => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state / 2 ** 32; };
  const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const pick = (list) => list[int(0, list.length - 1)];
  const chance = (p) => rand() < p;

  const names = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
  const vars = { DINT: names('vd', 5), INT: names('vi', 4), SINT: names('vs', 3), UINT: names('vu', 3), UDINT: names('vw', 3), LINT: names('vl', 3), BOOL: names('vb', 5), REAL: names('vr', 4), LREAL: names('vx', 2), WORD: names('vh', 3), BYTE: names('vy', 2) };
  const interesting = {
    DINT: [0, 1, -1, 2, 7, 100, -100, 32767, -32768, 65536, 2147483647, -2147483647],
    INT: [0, 1, -1, 3, 9, 127, -128, 1000, 32767, -32768],
    SINT: [0, 1, -1, 5, 127, -128, 100, -100],
    UINT: [0, 1, 2, 7, 255, 1000, 65535, 32768],
    UDINT: [0, 1, 3, 1000, 65536, 2147483647, 4294967295],
    LINT: [0, 1, -1, 9, 1000000, 4294967296, -4294967296, 9223372036854775807n],
    BYTE: [0, 1, 15, 128, 255], WORD: [0, 1, 255, 4096, 32768, 65535],
  };
  const literal = (type) => {
    if (type === 'BOOL') return chance(0.5) ? 'TRUE' : 'FALSE';
    // MATIEC writes REAL constants into C as doubles, so only values that a
    // float holds exactly give the same result on both sides.
    if (type === 'REAL') return pick(['0.0', '1.5', '-2.25', '0.125', '2.5', '-3.5', '1000.0', '0.5', '123.375']);
    if (type === 'LREAL') return pick(['0.0', '1.5', '-2.25', '0.1', '2.5', '-3.5', '1000.0', '0.5', '123.456']);
    return `${type}#${pick(interesting[type])}`;
  };
  const leaf = (type) => (chance(0.7) ? pick(vars[type]) : literal(type));

  function wide(type, depth) {
    if (depth <= 0 || chance(0.35)) return leaf(type);
    // The left operand is never a lone constant: MATIEC rejects a constant
    // expression that overflows, where this compiler warns and wraps.
    const a = () => { const e = wide(type, depth - 1); return /^\w+#/.test(e) ? pick(vars[type]) : e; };
    switch (int(0, 8)) {
      case 0: return `(${a()} + ${a()})`;
      case 1: return `(${a()} - ${a()})`;
      case 2: return `(${a()} * ${a()})`;
      case 3: return `(${a()} / LIMIT(${type}#1, ${a()}, ${type}#1000))`;
      case 4: return `(${a()} MOD LIMIT(${type}#0, ${a()}, ${type}#97))`;
      case 5: return `MIN(${a()}, ${a()})`;
      case 6: return `MAX(${a()}, ${a()})`;
      case 7: return `SEL(${bool(depth - 1)}, ${a()}, ${a()})`;
      default: return type === 'DINT' ? pick([`INT_TO_DINT(${leaf('INT')})`, `SINT_TO_DINT(${leaf('SINT')})`, `ABS(${a()})`, `f0(${a()}, ${a()})`, `va[LIMIT(1, ${leaf('INT')}, 5)]`, `rec.total`]) : a();
    }
  }

  function bool(depth) {
    if (depth <= 0 || chance(0.3)) return leaf('BOOL');
    switch (int(0, 4)) {
      case 0: return `(${bool(depth - 1)} AND ${bool(depth - 1)})`;
      case 1: return `(${bool(depth - 1)} OR ${bool(depth - 1)})`;
      case 2: return `(${bool(depth - 1)} XOR ${bool(depth - 1)})`;
      case 3: return `(NOT ${bool(depth - 1)})`;
      default: {
        const type = pick(['DINT', 'INT', 'SINT', 'UINT', 'UDINT', 'LINT', 'REAL', 'LREAL', 'WORD']);
        const side = () => (type === 'DINT' ? wide(type, 1) : leaf(type));
        return `(${side()} ${pick(['=', '<>', '<', '>', '<=', '>='])} ${side()})`;
      }
    }
  }

  function assignment() {
    const type = pick(['DINT', 'DINT', 'INT', 'INT', 'SINT', 'UINT', 'UDINT', 'LINT', 'BOOL', 'REAL', 'LREAL', 'WORD', 'BYTE', 'CONVERT', 'CONVERT']);
    if (type === 'BOOL') return `${pick(vars.BOOL)} := ${bool(3)};`;
    if (type === 'DINT' || type === 'UDINT' || type === 'LINT') {
      const target = type === 'DINT' && chance(0.2) ? pick([`va[LIMIT(1, ${leaf('INT')}, 5)]`, 'rec.total', `rec.items[${int(1, 3)}]`]) : pick(vars[type]);
      return `${target} := ${wide(type, 3)};`;
    }
    if (type === 'INT' || type === 'SINT' || type === 'UINT') {
      const a = pick(vars[type]), b = leaf(type);
      return `${pick(vars[type])} := ${pick([`${a} + ${b}`, `${a} - ${b}`, `${a} * ${b}`, `${a} / LIMIT(${type}#1, ${b}, ${type}#50)`, `${a} MOD LIMIT(${type}#0, ${b}, ${type}#9)`, a])};`;
    }
    if (type === 'REAL' || type === 'LREAL') {
      const a = pick(vars[type]), b = leaf(type);
      const e = pick([`${a} + ${b}`, `${a} - ${b}`, `${a} * ${b}`, `${a} / 3.0`, `${a} * ${pick(vars[type])} + ${pick(vars[type])}`, `${type === 'REAL' ? 'INT' : 'DINT'}_TO_${type}(${leaf(type === 'REAL' ? 'INT' : 'DINT')})`, `SQRT(ABS(${a}))`]);
      return `${pick(vars[type])} := LIMIT(-100000.0, ${e}, 100000.0);`;
    }
    if (type === 'WORD' || type === 'BYTE') {
      const a = pick(vars[type]), b = leaf(type);
      const n = int(0, type === 'WORD' ? 15 : 7);
      return `${pick(vars[type])} := ${pick([`${a} AND ${b}`, `${a} OR ${b}`, `${a} XOR ${b}`, `NOT ${a}`, `SHL(${a}, ${n})`, `SHR(${a}, ${n})`, `ROL(${a}, ${n})`, `ROR(${a}, ${n})`])};`;
    }
    return pick([
      `${pick(vars.INT)} := DINT_TO_INT(${leaf('DINT')});`,
      `${pick(vars.SINT)} := DINT_TO_SINT(${leaf('DINT')});`,
      `${pick(vars.UINT)} := DINT_TO_UINT(${leaf('DINT')});`,
      `${pick(vars.UDINT)} := LINT_TO_UDINT(${leaf('LINT')});`,
      `${pick(vars.DINT)} := UDINT_TO_DINT(${leaf('UDINT')});`,
      `${pick(vars.LINT)} := DINT_TO_LINT(${leaf('DINT')});`,
      `${pick(vars.INT)} := REAL_TO_INT(LIMIT(-30000.0, ${leaf('REAL')}, 30000.0));`,
      `${pick(vars.DINT)} := REAL_TO_DINT(${leaf('REAL')});`,
      `${pick(vars.DINT)} := LREAL_TO_DINT(${leaf('LREAL')});`,
      `${pick(vars.INT)} := TRUNC(LIMIT(-30000.0, ${leaf('REAL')}, 30000.0));`,
      `${pick(vars.REAL)} := LREAL_TO_REAL(${leaf('LREAL')});`,
      `${pick(vars.WORD)} := INT_TO_WORD(${leaf('INT')});`,
      `${pick(vars.BOOL)} := INT_TO_BOOL(${leaf('INT')});`,
      `${pick(vars.DINT)} := BOOL_TO_DINT(${leaf('BOOL')});`,
    ]);
  }

  function statement(depth, loop) {
    const r = rand();
    if (depth <= 0 || r < 0.6) return assignment();
    const block = (l = loop) => '\n' + Array.from({ length: int(1, 3) }, () => statement(depth - 1, l)).join('\n') + '\n';
    if (r < 0.70) return `IF ${bool(3)} THEN ${block()} ${chance(0.5) ? `ELSIF ${bool(2)} THEN ${block()}` : ''} ${chance(0.6) ? `ELSE ${block()}` : ''} END_IF;`;
    if (r < 0.77) return `CASE ${leaf('INT')} OF 0: ${block()} 1, 3: ${block()} -10..-2: ${block()} 100..30000: ${block()} ${chance(0.5) ? `ELSE ${block()}` : ''} END_CASE;`;
    if (r < 0.84 && loop < 2) {
      const counter = `vk${loop}`;
      const from = int(-3, 3);
      const step = pick([1, 2, 3, -1, -2]);
      const to = from + step * int(-1, 4);
      return `FOR ${counter} := ${from} TO ${to} BY ${step} DO ${block(loop + 1)} ${chance(0.3) ? `IF ${bool(2)} THEN EXIT; END_IF;` : ''} END_FOR;`;
    }
    if (r < 0.89 && loop < 2) {
      const counter = `vm${loop}`;
      return chance(0.5)
        ? `${counter} := 0; WHILE ${counter} < ${int(1, 4)} DO ${counter} := ${counter} + 1; ${block(loop + 1)} END_WHILE;`
        : `${counter} := 0; REPEAT ${counter} := ${counter} + 1; ${block(loop + 1)} UNTIL ${counter} >= ${int(1, 4)} END_REPEAT;`;
    }
    if (r < 0.94) return `acc${int(0, 1)}(amount := ${wide('DINT', 2)}, clear := ${bool(2)});`;
    if (r < 0.97) return `${pick(vars.DINT)} := f1(times := ${leaf('INT')}, io := ${pick(vars.DINT)}, over => ${pick(vars.BOOL)});`;
    return `${pick(vars.DINT)} := acc${int(0, 1)}.sum;`;
  }

  const declarations = Object.entries(vars).map(([type, list]) => list.map((n) => `${n} : ${type} := ${literal(type).replace(/^\w+#/, '')};`).join(' ')).join('\n  ');
  const body = Array.from({ length: int(12, 30) }, () => statement(3, 0)).join('\n');

  return `
TYPE Tally : STRUCT total : DINT; items : ARRAY[1..3] OF DINT; END_STRUCT; END_TYPE
FUNCTION f0 : DINT
VAR_INPUT a : DINT; b : DINT; END_VAR
VAR t : DINT; END_VAR
t := t + a * 3 - b;
f0 := t;
END_FUNCTION
FUNCTION f1 : DINT
VAR_INPUT times : INT; END_VAR
VAR_IN_OUT io : DINT; END_VAR
VAR_OUTPUT over : BOOL; END_VAR
VAR i : INT; END_VAR
FOR i := 1 TO 3 DO io := io + INT_TO_DINT(times); END_FOR;
over := io > 1000;
f1 := io / 3;
END_FUNCTION
FUNCTION_BLOCK Accum
VAR_INPUT amount : DINT; clear : BOOL; END_VAR
VAR_OUTPUT sum : DINT; calls : INT; END_VAR
VAR history : ARRAY[0..3] OF DINT; slot : INT; END_VAR
IF clear THEN sum := 0; END_IF;
history[slot] := amount;
slot := (slot + 1) MOD 4;
sum := sum + history[0] - history[3] + amount;
calls := calls + 1;
END_FUNCTION_BLOCK
PROGRAM main
VAR
  ${declarations}
  va : ARRAY[1..5] OF DINT := [5, -4, 3, -2, 1];
  rec : Tally;
  acc0, acc1 : Accum;
  vk0, vk1, vm0, vm1 : INT;
END_VAR
${body}
END_PROGRAM
`;
}
