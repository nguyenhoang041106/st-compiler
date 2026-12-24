# Language

Keywords and names are not case sensitive. Comments are `(* ... *)`, `/* ... */`
or `//` to the end of the line.

## Program units

| Unit | Notes |
|---|---|
| `PROGRAM` | Runs once per scan. Several run in the order written. |
| `FUNCTION_BLOCK` | Keeps its variables between calls. Declare an instance, then call it with named parameters. |
| `FUNCTION` | Returns a value by assigning to its own name. Locals start fresh on every call. |
| `TYPE` | Enumerations, structures, arrays and aliases. |
| `VAR_GLOBAL` | Seen by programs, functions and blocks. `VAR_EXTERNAL` may repeat the declaration, and its type is checked. |

Recursion is rejected, direct or indirect. A `CONFIGURATION` section is skipped.

Variable sections: `VAR`, `VAR_INPUT`, `VAR_OUTPUT`, `VAR_IN_OUT`, `VAR_TEMP`,
with `CONSTANT` (on `VAR`, `VAR_TEMP` and `VAR_GLOBAL`) and `RETAIN` (accepted,
no effect). A constant can be used in array bounds and starting values.

## Types

| Kind | Types |
|---|---|
| Boolean | `BOOL` |
| Signed integers | `SINT INT DINT LINT` |
| Unsigned integers | `USINT UINT UDINT ULINT` |
| Bit strings | `BYTE WORD DWORD LWORD` |
| Real | `REAL LREAL` |
| Time | `TIME`, to the millisecond |
| Your own | enumerations, `STRUCT`, `ARRAY[lo..hi, ...] OF` |

Literals: `12`, `1_000`, `16#FF`, `2#1010`, `8#17`, `3.5e2`, `INT#12`,
`T#1h2m3s4ms`, `TRUE`, `Color#Red`.

A `TYPE` may give a starting value (`Percent : INT := 50;`). A value on the
variable is laid over it: a structure keeps the fields you do not mention, and a
list for an array replaces the type's list.

## Statements

`:=`, `IF / ELSIF / ELSE`, `CASE` (values and `lo..hi` ranges), `FOR ... BY`,
`WHILE`, `REPEAT ... UNTIL`, `EXIT`, `CONTINUE`, `RETURN`, block calls with
`:=` inputs and `=>` outputs.

## Operators, tightest first

`( )`, unary `-` and `NOT`, `**`, `* / MOD`, `+ -`, `< > <= >=`, `= <>`,
`AND &`, `XOR`, `OR`. `AND_THEN` and `OR_ELSE` skip the right side when the left
one decides.

## Addresses

`x AT %IX0.0 : BOOL;` ties a variable to the process image. Areas are `%I`
(inputs, read only), `%Q` (outputs) and `%M` (flags). Sizes are `X` (bit), `B`,
`W`, `D`, `L`. The number counts in units of the size, so `%IW1` is bytes 2
and 3, and `%IX2.0` is the low bit of `%IW1`. A single bit of a bit string or
integer is `x.3` or `x.%X3`. A single bit cannot be passed to `VAR_IN_OUT`.

## Standard functions and blocks

- Numbers: `ABS SQRT LN LOG EXP SIN COS TAN ASIN ACOS ATAN EXPT TRUNC`
- Choice: `MIN MAX LIMIT SEL MUX`
- Bits: `SHL SHR ROL ROR`
- Conversions: `<FROM>_TO_<TO>`, for example `REAL_TO_INT`
- `TIME()`: time since the program started
- Blocks: `TON TOF TP R_TRIG F_TRIG SR RS CTU CTD CTUD`

## Behaviour that differs between PLCs

| Case | Here |
|---|---|
| Integer overflow | Wraps at the width of the type |
| `AND`, `OR` | Evaluate both sides |
| REAL to integer | Rounds half to even, stops at the limits, NaN gives 0 |
| Integer division by zero | Fault |
| REAL division by zero | Infinity or NaN, no fault |
| `x MOD 0` | 0 |
| Index outside an array | Fault |
| A scan that loops more than 1,000,000 times | Fault |
| `CTU` after reaching `PV` | Keeps counting, up to 32767 |
| `TON` with `PT` of zero | `Q` is set in the same scan |

A fault stops the program and names the line. **Reset** starts again.
