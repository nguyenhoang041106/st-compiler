(* Clamp and stamp: A+ B+ B- A-, written as a step sequence.
   Each step waits for the reed switch that says its movement has finished. *)

PROGRAM ClampAndStamp
VAR
    a0 AT %IX0.0 : BOOL;
    a1 AT %IX0.1 : BOOL;
    b0 AT %IX0.2 : BOOL;
    b1 AT %IX0.3 : BOOL;
    startPb  AT %IX0.4 : BOOL;
    repeatSw AT %IX0.5 : BOOL;
    aOut  AT %QX0.0 : BOOL;
    aBack AT %QX0.1 : BOOL;
    bOut  AT %QX0.2 : BOOL;
    bBack AT %QX0.3 : BOOL;

    step  : INT;
    parts : CTU;
    done  : BOOL;
END_VAR

done := FALSE;
CASE step OF
    0:  IF (startPb OR repeatSw) AND a0 AND b0 THEN step := 1; END_IF;
    1:  IF a1 THEN step := 2; END_IF;                (* clamped *)
    2:  IF b1 THEN step := 3; END_IF;                (* stamped *)
    3:  IF b0 THEN step := 4; END_IF;                (* stamp is clear *)
    4:  IF a0 THEN step := 0; done := TRUE; END_IF;  (* released *)
END_CASE;

aOut  := step = 1;
bOut  := step = 2;
bBack := step = 3;
aBack := step = 4;

parts(CU := done, PV := 100);
END_PROGRAM
