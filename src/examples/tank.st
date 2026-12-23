(* Tank level with a PI controller.
   The program is called every 10 ms, so the integral adds up error * 0.01 s.
   Clamping the integral stops it winding up while the valve is at its limit. *)

FUNCTION_BLOCK PI
VAR_INPUT
    setpoint, actual : REAL;
    kp, ki           : REAL;
END_VAR
VAR_OUTPUT
    out : REAL;              (* 0 .. 1000 *)
END_VAR
VAR
    integral : REAL;
    error    : REAL;
END_VAR
    error := setpoint - actual;
    integral := LIMIT(0.0, integral + ki * error * 0.01, 1000.0);
    out := LIMIT(0.0, kp * error + integral, 1000.0);
END_FUNCTION_BLOCK

PROGRAM TankControl
VAR
    level      AT %IW0   : INT;
    setpoint   AT %IW1   : INT;
    highSwitch AT %IX4.0 : BOOL;
    valve      AT %QW2   : INT;
    alarm      AT %QX0.0 : BOOL;

    controller : PI;
END_VAR

controller(setpoint := INT_TO_REAL(setpoint),
           actual   := INT_TO_REAL(level),
           kp := 8.0,
           ki := 2.0);
valve := REAL_TO_INT(controller.out);
alarm := highSwitch;
END_PROGRAM
