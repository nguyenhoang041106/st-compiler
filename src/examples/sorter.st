(* Box sorter.
   The beams read a box before it reaches the pusher, so the program has to
   remember what is on its way. A short queue does that. *)

PROGRAM Sorter
VAR
    lowBeam    AT %IX0.0 : BOOL;
    highBeam   AT %IX0.1 : BOOL;
    atPusher   AT %IX0.2 : BOOL;
    startPb    AT %IX0.4 : BOOL;
    stopPb     AT %IX0.5 : BOOL;   (* normally closed: TRUE until pressed *)
    belt       AT %QX0.0 : BOOL;
    pusher     AT %QX0.1 : BOOL;

    running    : BOOL;
    sawTall    : BOOL;             (* the box now in the beams *)
    queue      : ARRAY[0..7] OF BOOL;
    head, tail : INT;
    boxLeft    : F_TRIG;
    boxArrived : R_TRIG;
    push       : TP;
END_VAR

(* Start/stop with seal-in *)
running := (startPb OR running) AND stopPb;
belt := running;

(* Remember whether the box in the beams is tall *)
IF highBeam THEN
    sawTall := TRUE;
END_IF;

boxLeft(CLK := lowBeam);
IF boxLeft.Q THEN
    queue[tail] := sawTall;
    tail := (tail + 1) MOD 8;
    sawTall := FALSE;
END_IF;

(* The same box, now at the pusher *)
boxArrived(CLK := atPusher);
push(IN := boxArrived.Q AND queue[head], PT := T#400ms);
IF boxArrived.Q THEN
    head := (head + 1) MOD 8;
END_IF;

pusher := push.Q;
END_PROGRAM
