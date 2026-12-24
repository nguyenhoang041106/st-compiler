# How it works

## The whole path

```
source text
  -> lexer      cuts it into words, numbers and symbols
  -> parser     builds a tree: which statement contains which expression
  -> checker    finds every name, gives every expression a type, decides where
                each variable lives in memory
  -> generator  turns the typed tree into WebAssembly instructions
  -> encoder    writes those instructions as the bytes of a .wasm file
  -> runtime    loads the module and calls its scan function every 10 ms
```

Each step has its own file in `src/compiler/`: `lexer.js`, `parser.js`,
`check.js`, `codegen.js`, `wasm.js`.

## The scan cycle

A PLC does not run a program once. It repeats: read the inputs, run the program,
write the outputs. The runtime does the same. The simulated machine writes its
sensors into the input area of memory, `scan` runs, and the machine reads the
output area and moves a little.

## Memory

WebAssembly has one flat array of bytes. Every variable gets a fixed address in
it, decided at compile time. Structured Text has no recursion, so there is never
a second copy of a function's variables to make room for.

| Area | Holds |
|---|---|
| start | the clock, in milliseconds |
| `%I`, `%Q`, `%M` | the process image |
| the rest | programs, block instances, function frames |

A function block is one piece of code plus one block of memory per instance.
The code receives the address of its instance and adds each variable's offset.
That is why two timers of the same type do not disturb each other.

## One statement, followed through

```
a := a + b;        (* a and b are INT *)
```

becomes

```wat
i32.const 0               ;; base address for the store
i32.const 0
i32.load16_s offset=1040  ;; a
i32.const 0
i32.load16_s offset=1042  ;; b
i32.add
i32.extend16_s            ;; wrap to 16 bits, as an INT does
i32.store16 offset=1040   ;; a
```

WebAssembly is a stack machine: each instruction takes its operands from the
stack and puts its result back. It has no 16-bit arithmetic, so the compiler
adds `i32.extend16_s` to keep `INT` behaving like `INT`.

## Errors

The checker never stops at the first problem if it can continue safely. Every
message has a code, a line and column, and where possible a hint ("did you mean
`counter`?"). If the parser finds a syntax error, the type checks are skipped,
because they would only report its side effects.

At run time, the generated code checks array indexes, divisors and a loop
budget itself. When a check fails it calls out to JavaScript with a number that
stands for a source line.

## Stepping and breakpoints

WebAssembly cannot be paused from JavaScript. The debugger works round that:

1. Before a scan starts, copy all of memory.
2. The compiled code calls `step(n)` before statement number `n`.
3. To stop there, throw an exception out of the module.
4. To go on, put the copy of memory back and run the same scan again, ignoring
   the first stops already visited.

This works because a scan is deterministic: the same memory gives the same
result. Values changed while paused are recorded with the position where they
were changed, and made again at that position on each replay.

The cost is that every step runs the scan again from its start. For programs of
this size that takes well under a millisecond. It would not suit a scan that
runs for seconds.

## Forcing

A forced variable is written before and after every scan. The program may
overwrite it in the middle of a scan, but what leaves the scan, and so what the
machine sees, is the forced value.

## How we know it is right

- Hand-worked values for each feature.
- The same programs run through MATIEC, a separate open-source compiler that
  turns Structured Text into C. Every variable is compared after every scan.
  Random programs are included.
- WABT, the WebAssembly project's own tool kit, checks that the bytes are a
  valid module and that they match the text form.
- Each example program is run against its machine, which records anything
  unsafe that happens.

Details and limits are in [verification.md](verification.md).

## Questions you may be asked

**Why write a compiler and not an interpreter?**
An interpreter walks the tree on every scan. A compiler does the looking-up
once, so running is cheap, and it shows how a source language maps to a
machine. The price is that debugging needs extra work, which is why the replay
debugger exists.

**Why WebAssembly?**
It runs in every current browser, it is a small and well-defined instruction
set, and it has real integer and floating-point types. JavaScript alone has no
32-bit float or 64-bit integer arithmetic that behaves like a PLC's without
extra care.

**What is the difference between the parser and the checker?**
The parser asks whether the text is shaped like a program. The checker asks
whether it makes sense: is the name declared, do the types fit.

**What kind of parser is it?**
Recursive descent for statements, with a precedence table for expressions. Each
grammar rule is a function, which makes precise error messages easy.

**How do types work with a literal such as `5`?**
It has no type of its own yet. It takes the type of what it meets, and the
checker rejects it if it does not fit (`SINT := 200`).

**What happens on integer overflow?**
The value wraps, as on most PLCs. The generator adds a sign extension or a mask
after each operation on 8 and 16-bit types.

**Why does `AND` evaluate both sides?**
Many PLCs do, and a program may rely on a function on the right being called.
`AND_THEN` is there when the right side must be skipped.

**How is a timer implemented?**
`TON` is written in Structured Text and compiled with the program. It remembers
when its input came on and compares the clock with that.

**What would you change for a real PLC?**
Run on a fixed-period task with a hardware watchdog, map the process image to
real I/O, keep `RETAIN` variables across power loss, and allow online change.
None of that is here.

**How did you test a compiler?**
By comparing it with an independent one on thousands of values. A test that
only compares the compiler with its author's expectations shares the author's
mistakes.

**What did the comparison teach you?**
Where compilers legitimately differ. MATIEC computes `REAL` literals in double
precision, and its `ABS` keeps the sign of minus zero. The tests had to allow
for those two, on purpose and in writing.

**What is weak about the design?**
Replay makes stepping cost grow with the length of the scan. The editor is a
plain text box with colouring behind it, not a full code editor. The language
is a subset.
