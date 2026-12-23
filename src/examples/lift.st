(* Three-floor lift.
   The lift keeps going the way it is going while there are calls that way,
   then turns round. The door must be closed before the motor may run. *)

TYPE LiftState : (Idle, Moving, Opening, Holding, Closing); END_TYPE

PROGRAM Lift
VAR
    button0 AT %IX0.0 : BOOL;
    button1 AT %IX0.1 : BOOL;
    button2 AT %IX0.2 : BOOL;
    sensor0 AT %IX0.3 : BOOL;
    sensor1 AT %IX0.4 : BOOL;
    sensor2 AT %IX0.5 : BOOL;
    closed  AT %IX0.6 : BOOL;
    opened  AT %IX0.7 : BOOL;
    motorUp   AT %QX0.0 : BOOL;
    motorDown AT %QX0.1 : BOOL;
    openDoor  AT %QX0.2 : BOOL;
    lamp0 AT %QX0.3 : BOOL;
    lamp1 AT %QX0.4 : BOOL;
    lamp2 AT %QX0.5 : BOOL;

    state  : LiftState;
    calls  : ARRAY[0..2] OF BOOL;
    floor  : INT;                  (* the last floor passed *)
    goingUp: BOOL := TRUE;
    above, below : BOOL;
    i      : INT;
    hold   : TON;
END_VAR

(* Remember the calls *)
calls[0] := calls[0] OR button0;
calls[1] := calls[1] OR button1;
calls[2] := calls[2] OR button2;

IF sensor0 THEN floor := 0; END_IF;
IF sensor1 THEN floor := 1; END_IF;
IF sensor2 THEN floor := 2; END_IF;

above := FALSE;
below := FALSE;
FOR i := 0 TO 2 DO
    IF calls[i] AND i > floor THEN above := TRUE; END_IF;
    IF calls[i] AND i < floor THEN below := TRUE; END_IF;
END_FOR;

hold(IN := state = Holding, PT := T#2s);

CASE state OF
    Idle:
        IF calls[floor] THEN
            state := Opening;
        ELSIF above AND (goingUp OR NOT below) THEN
            goingUp := TRUE;
            state := Moving;
        ELSIF below THEN
            goingUp := FALSE;
            state := Moving;
        END_IF;

    Moving:
        IF calls[floor] AND ((floor = 0 AND sensor0) OR (floor = 1 AND sensor1)
                             OR (floor = 2 AND sensor2)) THEN
            state := Opening;
        END_IF;

    Opening:
        calls[floor] := FALSE;
        IF opened THEN state := Holding; END_IF;

    Holding:
        calls[floor] := FALSE;
        IF hold.Q THEN state := Closing; END_IF;

    Closing:
        IF calls[floor] THEN
            state := Opening;          (* somebody pressed again *)
        ELSIF closed THEN
            state := Idle;
        END_IF;
END_CASE;

motorUp   := state = Moving AND goingUp;
motorDown := state = Moving AND NOT goingUp;
openDoor  := state = Opening OR state = Holding;
lamp0 := calls[0];
lamp1 := calls[1];
lamp2 := calls[2];
END_PROGRAM
