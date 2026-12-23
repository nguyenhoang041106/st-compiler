// Sources that between them reach every part of the code generator.
export const EVERYTHING = `
TYPE Colour : (Red, Amber, Green); Point : STRUCT x, y : REAL; tag : BYTE; END_STRUCT; END_TYPE
VAR_GLOBAL total : LINT; grid : ARRAY[0..2, 1..3] OF INT; END_VAR
FUNCTION norm : REAL VAR_INPUT p : Point; END_VAR norm := SQRT(p.x ** 2.0 + p.y ** 2.0); END_FUNCTION
FUNCTION swap : BOOL VAR_IN_OUT a, b : DINT; END_VAR VAR_TEMP t : DINT; END_VAR t := a; a := b; b := t; swap := TRUE; END_FUNCTION
FUNCTION_BLOCK Counter VAR_INPUT step : INT := 1; END_VAR VAR_OUTPUT value : DINT; END_VAR value := value + step; END_FUNCTION_BLOCK
PROGRAM p
VAR
  i, j : INT; u : UDINT := 7; w : ULINT := 9; h : WORD := 16#F0F0; q : LWORD; r : REAL := 2.5; x : LREAL := -3.5;
  c : Colour; spot : Point; d, e : DINT := 4; ok : BOOL; t : TIME := T#5s;
  blocks : ARRAY[1..2] OF Counter; button AT %IX0.0 : BOOL; level AT %IW2 : INT; lamp AT %QX0.3 : BOOL; word AT %MD4 : DINT;
END_VAR
VAR_EXTERNAL total : LINT; grid : ARRAY[0..2, 1..3] OF INT; END_VAR
FOR i := 0 TO 2 DO
  FOR j := 3 TO 1 BY -1 DO
    grid[i, j] := i * j + level;
    IF grid[i, j] > 5 AND_THEN grid[i, j] < 100 OR_ELSE button THEN CONTINUE; END_IF;
  END_FOR;
END_FOR;
WHILE d > 0 DO d := d - 1; IF d = 1 THEN EXIT; END_IF; END_WHILE;
REPEAT e := e + 2; UNTIL e >= 10 END_REPEAT;
CASE c OF Red: c := Amber; Amber: c := Green; ELSE c := Red; END_CASE;
CASE level OF -5..-1, 3: lamp := TRUE; 10..20: RETURN; END_CASE;
spot.x := r; spot.y := REAL_TO_INT(r); spot.tag := 16#FF;
r := norm(spot) + SIN(r) + COS(r) + TAN(r) + ASIN(0.5) + ACOS(0.5) + ATAN(r) + LN(r) + LOG(r) + EXP(r) + ABS(-r) + EXPT(r, 2);
x := x * 2.0 - LREAL_TO_REAL(x) / 3.0;
ok := swap(a := d, b := e);
blocks[1](step := 2); blocks[2](); total := DINT_TO_LINT(blocks[1].value + blocks[2].value) * total;
u := u / 3 + u MOD 5; w := w / 3 + w MOD 5; total := total / 3 + total MOD 5;
h := ROL(h, 3) OR ROR(h, 2) XOR SHL(h, 1) AND NOT SHR(h, 4); q := ROL(q, 1);
ok := h.3 AND e.%X0 OR (c >= Amber) XOR (r <> 1.0);
i := MIN(i, j, 3) + MAX(i, 1) + LIMIT(0, j, 9) + SEL(ok, i, j) + MUX(1, 10, 20) + TRUNC(r) + ABS(j);
t := t + T#1ms * 3 + TIME() - TIME();
word := word + 1; lamp := NOT lamp;
END_PROGRAM
`;

export const STDLIB_USE = `
PROGRAM p
VAR a : R_TRIG; b : F_TRIG; c : SR; d : RS; e : TON; f : TOF; g : TP; h : CTU; i : CTD; j : CTUD; x : BOOL; END_VAR
x := NOT x;
a(CLK := x); b(CLK := x); c(S1 := x, R := a.Q); d(S := x, R1 := b.Q);
e(IN := x, PT := T#10ms); f(IN := x, PT := T#10ms); g(IN := x, PT := T#10ms);
h(CU := x, PV := 3); i(CD := x, LD := a.Q, PV := 3); j(CU := x, CD := b.Q, PV := 3);
END_PROGRAM
`;
