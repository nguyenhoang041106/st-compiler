# Decisions

Each entry says what was chosen and why. Choices made while building, without
asking first, so any of them can be changed.

## Shape of the project

1. **Plain JavaScript modules, no build step, no runtime dependencies.** The page
   runs from any static server, the code that is read is the code that runs, and
   the same compiler runs in Node for tests. A parser generator or a Wasm
   library would have hidden the parts worth understanding.
2. **The compiler writes WebAssembly bytes itself.** The encoder is small, and
   the same instruction list also prints as readable WAT. Outside tools (wabt)
   are used only to check the output.
3. **All ST variables live in linear memory at fixed addresses.** ST has no
   recursion, so every variable has one known place. The watch table reads memory
   directly, and a function block is the same code called with a different base
   address.
4. **Stepping works by replay.** Before each scan the runtime copies memory. To
   stop at the n-th statement it restores the copy and runs the scan again until
   a hook at the n-th statement throws. A scan has no hidden inputs, so the
   replay is exact, and the compiled code needs no pause or resume machinery.
   The cost is that each step re-runs the scan so far, which is far below what a
   person can notice for programs of this size.
5. **The standard function blocks (TON, CTU, R_TRIG and so on) are written in ST**
   and compiled with the user's program.

## Language

6. **Scope:** PROGRAM, FUNCTION_BLOCK, FUNCTION; all integer, bit-string, real,
   BOOL and TIME types; enumerations, structures, arrays; all ST statements;
   direct addresses (`%IX0.0`, `%QW1`, `%MD2`). Left out: strings, dates,
   pointers, references, methods and interfaces, the other four IEC languages.
7. **Integer arithmetic wraps at the width of its type**, at every operation.
8. **`AND` and `OR` evaluate both sides**, as most PLCs do. `AND_THEN` and
   `OR_ELSE` are offered for guarding an index or a divisor.
9. **REAL to integer rounds half to even** (2.5 becomes 2, 3.5 becomes 4), the
   same as MATIEC and IEC 60559. Out-of-range values stop at the limit of the
   target type and NaN becomes 0.
10. **Faults stop the program with a source line**: division by zero, index out
    of range, and a watchdog for loops that run too long. `x MOD 0` is 0, as
    the standard says.
11. **Narrowing conversions must be written out** (`REAL_TO_INT`). Widening is
    implicit only where no value can change meaning.
12. **`FOR` evaluates the end and step once**, and ends the loop at the limit of
    the counter's type instead of wrapping round and running on. The counter
    itself is left holding the wrapped value (a `SINT` run to 127 ends as -128).
13. **Real addresses overlap as on a PLC:** `%IX0.0` is bit 0 of byte 0 and
    `%IW0` is bytes 0 and 1.

## Checking

14. **MATIEC is the outside referee.** It is an independent open-source IEC
    61131-3 compiler (ST to C). The same programs run through both and every
    variable is compared after every scan.

15. **Counters count past their preset.** `CTU` and `CTD` follow the standard's
    definition and stop only at the limits of `INT`. MATIEC stops at `PV` and 0.
16. **Block parameters must be named.** Positional block calls are easy to get
    wrong and unreadable afterwards.
17. **`**` needs a REAL or LREAL base**, as the standard's `EXPT` does.
18. **`CONFIGURATION` is skipped.** There is one fixed task: every program, once
    per scan, every 10 ms.

## Interface

19. **A text box over a coloured copy**, not a code editor library. It keeps the
    project free of dependencies and keeps the browser's own undo, selection
    and phone keyboard. It gives up code completion and multiple cursors.
20. **The page looks like a control cabinet**: grey enclosure, traffic blue,
    inputs and outputs as terminals on a rail, so wiring an address to a
    variable is something you can see.
21. **On a phone, one of code, machine and watch at a time.** A breakpoint
    switches to the code.
22. **A forced variable is set before and after each scan.** The program may
    overwrite it mid-scan, but the machine always sees the forced value.

## Corners found in review

23. **Starting values follow MATIEC:** a structure keeps the fields a variable
    does not mention; a list for an array replaces the type's list, and the
    elements not listed take the element type's own starting value.
24. **A standard function on a line of its own is an error.** It only works out
    a value, so the line is nearly always a forgotten `x :=`.
25. **A variable does not hide a standard function.** With a variable `max`,
    `MAX(max, 1)` still works, because a number cannot be called.
26. **A call takes its arguments and gives its outputs as if each were copied
    at once**, so an index such as `a[f(1)]` cannot change them underneath.
27. **`ELSIF` conditions are steps of their own**, so a fault in one names its
    line and a breakpoint can sit on it.
28. **A slow program runs slower than real time; the page does not freeze.** Each
    frame spends at most 50 ms on scans and drops the ones it still owes.
29. **Restore example asks first** when the text differs from the example,
    because it is the one button that destroys work.

## Git

30. Every commit is authored and committed by Nguyễn Hoàng only, unsigned.
