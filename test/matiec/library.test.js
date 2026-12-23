// The standard function blocks and hand-written programs against MATIEC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { available, compare } from './harness.js';

const skip = available ? false : 'MATIEC not found (set MATIEC_DIR)';

// Small deterministic generator, so a failure can be repeated.
function random(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 2 ** 32; };
}

// Input bits that hold their value for a while, so timers get to run out.
function waves(seed, names, stay = 0.85) {
  const r = random(seed);
  const state = Object.fromEntries(names.map((n) => [n, false]));
  const history = [];
  for (let k = 0; k <= 2000; k++) {
    for (const n of names) if (r() > stay) state[n] = !state[n];
    history.push({ ...state });
  }
  return (k) => history[k];
}

for (const fb of ['TON', 'TOF', 'TP']) {
  for (const [pt, seed] of [['T#10ms', 1], ['T#35ms', 2], ['T#100ms', 3], ['T#250ms', 4]]) {
    test(`${fb} with PT = ${pt} matches`, { skip }, async () => {
      const src = `PROGRAM main VAR go : BOOL; t : ${fb}; q : BOOL; et : TIME; END_VAR
        t(IN := go, PT := ${pt}); q := t.Q; et := t.ET; END_PROGRAM`;
      assert.ok(await compare(src, { scans: 500, inputs: waves(seed, ['go']) }) > 1000);
    });
  }
}

test('edge detectors and bistables match', { skip }, async () => {
  const src = `PROGRAM main VAR a, b : BOOL; re : R_TRIG; fe : F_TRIG; f1 : SR; f2 : RS; q1, q2, q3, q4 : BOOL; END_VAR
    re(CLK := a); fe(CLK := a); f1(S1 := a, R := b); f2(S := a, R1 := b);
    q1 := re.Q; q2 := fe.Q; q3 := f1.Q1; q4 := f2.Q1; END_PROGRAM`;
  await compare(src, { scans: 400, inputs: waves(7, ['a', 'b'], 0.6) });
});

// Here the two libraries differ on purpose past the preset: this one keeps
// counting (as the standard's PVmax allows, and as CODESYS does), MATIEC stops.
// Up to the preset they must agree.
test('counters match up to the preset', { skip }, async () => {
  const src = `PROGRAM main VAR cu, cd, r, ld : BOOL; u : CTU; d : CTD; uq, dq : BOOL; ucv, dcv : INT; END_VAR
    u(CU := cu, R := r, PV := 5); uq := u.Q; ucv := MIN(u.CV, 5);
    d(CD := cd, LD := ld, PV := 4); dq := d.Q; dcv := MAX(d.CV, 0); END_PROGRAM`;
  await compare(src, { scans: 600, inputs: waves(11, ['cu', 'cd', 'r', 'ld'], 0.7), ignore: ['u.CV', 'd.CV'] });
});

test('rounding, division signs and wrap-around match', { skip }, async () => {
  const src = `PROGRAM main VAR
      x : REAL := -10.0; a, b : INT; lr : LREAL; d, q, m : DINT := 7; s : SINT; u : UINT; w : WORD := 16#1234;
    END_VAR
    x := x + 0.25; a := REAL_TO_INT(x); b := TRUNC(x); lr := REAL_TO_LREAL(x) / 3.0;
    d := d * 31 - 3; q := d / 7; m := d MOD 7;
    s := s + SINT#17; u := u - UINT#9999; w := ROL(w, 3) XOR SHL(w, 2);
    END_PROGRAM`;
  await compare(src, { scans: 100 });
});

// The referee has to be able to say no: past the preset the counters differ.
test('the comparison does report a difference', { skip }, async () => {
  const src = `PROGRAM main VAR go : BOOL; u : CTU; END_VAR go := NOT go; u(CU := go, PV := 2); END_PROGRAM`;
  await assert.rejects(compare(src, { scans: 20 }), /u\.CV is 3 here, 2 in MATIEC/);
});
