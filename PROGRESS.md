# Progress

| Milestone | State | What was checked |
|---|---|---|
| 1. Lexer, parser, type checker, error messages | done | `test/diagnostics.test.js`: code, line, column and wording of each message |
| 2. Code generator, runtime, standard function blocks | done | `test/execute.test.js`: hand-worked values |
| 3. Comparison with MATIEC, validation with WABT | done | `test/matiec/`: standard blocks and random programs give the same values; `test/wat.test.js`: modules validate and match their text view |
| 4. Debugger: step into, over and out, breakpoints, writing and forcing | done | `test/debugger.test.js`, including that stepping gives the same memory as running freely |
| 5. Five simulated machines, each with an example program | done | `test/machines.test.js`: every example runs without a violation over several seeds; broken programs are caught |
