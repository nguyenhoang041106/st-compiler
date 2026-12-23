(* A tour of the language, with no machine attached.
   Set a breakpoint, press Run, then step through and watch the values change. *)

TYPE
    Grade : (Fail, Pass, Merit);
    Sample : STRUCT
        value : REAL;
        valid : BOOL;
    END_STRUCT;
END_TYPE

FUNCTION Average : REAL
VAR_INPUT
    data : ARRAY[1..5] OF Sample;
END_VAR
VAR
    i, n : INT;
    sum  : REAL;
END_VAR
    sum := 0.0;
    n := 0;
    FOR i := 1 TO 5 DO
        IF data[i].valid THEN
            sum := sum + data[i].value;
            n := n + 1;
        END_IF;
    END_FOR;
    IF n > 0 THEN
        Average := sum / INT_TO_REAL(n);
    ELSE
        Average := 0.0;
    END_IF;
END_FUNCTION

FUNCTION_BLOCK Blinker
VAR_INPUT
    period : TIME;
END_VAR
VAR_OUTPUT
    lamp : BOOL;
END_VAR
VAR
    timer : TON;
END_VAR
    timer(IN := NOT timer.Q, PT := period);
    IF timer.Q THEN
        lamp := NOT lamp;
    END_IF;
END_FUNCTION_BLOCK

PROGRAM Tour
VAR
    samples : ARRAY[1..5] OF Sample;
    mean    : REAL;
    grade   : Grade;
    blink   : Blinker;
    cycles  : UDINT;
    flags   : WORD := 16#0001;
    next    : INT := 1;
END_VAR

cycles := cycles + 1;
blink(period := T#500ms);

(* A new reading every 100 scans *)
IF cycles MOD 100 = 1 THEN
    samples[next].value := 40.0 + 10.0 * SIN(UDINT_TO_REAL(cycles) / 250.0);
    samples[next].valid := TRUE;
    next := next MOD 5 + 1;
    flags := ROL(flags, 1);
END_IF;

mean := Average(data := samples);

CASE REAL_TO_INT(mean) OF
    0..39:  grade := Fail;
    40..44: grade := Pass;
ELSE
    grade := Merit;
END_CASE;
END_PROGRAM
