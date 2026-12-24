# Progress

| Milestone | State | What was checked |
|---|---|---|
| 1. Lexer, parser, type checker, error messages | done | `test/diagnostics.test.js`: code, line, column and wording of each message |
| 2. Code generator, runtime, standard function blocks | done | `test/execute.test.js`: hand-worked values |
| 3. Comparison with MATIEC, validation with WABT | done | `test/matiec/`: standard blocks and random programs give the same values; `test/wat.test.js`: modules validate and match their text view |
| 4. Debugger: step into, over and out, breakpoints, writing and forcing | done | `test/debugger.test.js`, including that stepping gives the same memory as running freely |
| 5. Five simulated machines, each with an example program | done | `test/machines.test.js`: every example runs without a violation over several seeds; broken programs are caught |
| 6. Browser editor: breakpoints, stepping, watch table, I/O terminals, machine drawings, WebAssembly view | done | `test/e2e/run.mjs` in Chrome at 1280, 390 and 320 px: every example runs, no console errors, no sideways scrolling, labels in drawings clear of each other; `test/session.test.js`, `test/ui.test.js` |
| 7. Documentation: language, design, decisions, verification | done | Read against the code |
| 8. Independent review by a fresh agent; compiler faults fixed | done | `test/corners.test.js`, each written to fail first; MATIEC comparison rerun |
| 9. One message per mistake | done | `test/diagnostics.test.js`: missing `THEN`, `DO`, `OF`, `:`, `END_VAR`, reserved names, open comments |
| 10. Page faults from the review fixed | done | `test/session.test.js`, `test/serve.test.js`, `test/e2e/run.mjs` |
