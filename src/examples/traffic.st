(* Pedestrian crossing as a state machine.
   One timer measures the time spent in the current phase: it is switched off
   for one scan whenever the phase changes. *)

TYPE Phase : (CarsGo, CarsYellow, ClearCars, Walk, ClearPeople); END_TYPE

PROGRAM Crossing
VAR
    button    AT %IX0.0 : BOOL;
    carRed    AT %QX0.0 : BOOL;
    carYellow AT %QX0.1 : BOOL;
    carGreen  AT %QX0.2 : BOOL;
    wait      AT %QX0.3 : BOOL;
    go        AT %QX0.4 : BOOL;

    state, last : Phase;
    inPhase   : TON;
    limit     : TIME;
    request   : BOOL;
END_VAR

IF button AND state <> Walk THEN
    request := TRUE;
END_IF;

CASE state OF
    CarsGo:      limit := T#8s;    (* the cars' minimum share *)
    CarsYellow:  limit := T#3s;
    ClearCars:   limit := T#2s;    (* all red *)
    Walk:        limit := T#6s;
    ClearPeople: limit := T#4s;    (* time to finish crossing *)
END_CASE;

inPhase(IN := state = last, PT := limit);
last := state;

IF inPhase.Q THEN
    CASE state OF
        CarsGo:
            IF request THEN state := CarsYellow; END_IF;
        CarsYellow:
            state := ClearCars;
        ClearCars:
            state := Walk;
            request := FALSE;
        Walk:
            state := ClearPeople;
        ClearPeople:
            state := CarsGo;
    END_CASE;
END_IF;

carGreen  := state = CarsGo;
carYellow := state = CarsYellow;
carRed    := NOT (carGreen OR carYellow);
go        := state = Walk;
wait      := NOT go;
END_PROGRAM
