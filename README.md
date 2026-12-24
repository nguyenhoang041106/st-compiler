# ST bench

A compiler for a useful subset of IEC 61131-3 Structured Text, the language
used to program PLCs, that targets WebAssembly. It runs in the browser with an
editor, breakpoints and stepping, a watch table with forcing, and five
simulated machines for the programs to drive.

No build step and no runtime dependencies: plain JavaScript modules.

**Try it in the browser: <https://nguyenhoang041106.github.io/st-compiler/>**

![The box sorter running](docs/images/desktop-sorter.png)

## Run it

```sh
npm start            # serves http://127.0.0.1:8080
```

Any static file server works. Opening `index.html` straight from the disk does
not, because browsers refuse to load modules from a file.

## Try it

1. Pick **Box sorter**, press **Run**, then press **Start** on the machine.
2. Click a line number to set a breakpoint. Use **Step into**, **Step over**
   and **Step out**, and watch the variables change.
3. Click an input terminal to force it: TRUE, then FALSE, then released.
4. Break the program (delete a `;`) and read the message.
5. Open the **WebAssembly** tab to see what was generated.
6. **Save file** and **Open file** keep your own programs. An opened program
   drives the machine of the example that is selected.

| Example | What the program has to do |
|---|---|
| Box sorter | Push tall boxes off a belt while short ones ride to the end |
| Pedestrian crossing | A state machine for cars and people, with a clear gap |
| Tank level | A PI controller, written as a function block |
| Three-floor lift | Answer calls, and never move with the door open |
| Clamp and stamp | A pneumatic sequence A+ B+ B- A- |
| Language tour | No machine: types, functions and blocks to step through |

## Command line

```sh
node tools/stc.mjs program.st                  # check and report
node tools/stc.mjs program.st -o program.wasm  # write the module
node tools/stc.mjs program.st --wat            # print the text form
node tools/stc.mjs program.st --run 250        # run 250 scans, print variables
```

A mistake is reported with its place, and a hint where one helps:

```
error E-ASSIGN-EQ at line 4, column 11: use ':=' to assign; '=' only compares
  4 |     speed = limit
    |           ^
```

## Test it

```sh
npm ci
npm test                                     # compiler, runtime, debugger, machines
npm run e2e                                  # the page in Chrome, desktop and phone widths
MATIEC_DIR=/path/to/matiec npm run matiec    # compare with another compiler
```

`npm run e2e` needs Chrome; set `CHROME=/path/to/chrome` if it is not found.
How to build MATIEC is in [docs/verification.md](docs/verification.md).

## What it does not do

- No strings, dates, pointers, references, methods or interfaces.
- No Ladder, Function Block Diagram, Sequential Function Chart or Instruction List.
- No `CONFIGURATION` scheduling: every `PROGRAM` runs once per scan, in the
  order written, every 10 ms of simulated time.
- No connection to real PLC hardware, and no claim of conformance to the
  standard. It is a learning and simulation tool.

## Read more

- [docs/language.md](docs/language.md): what the compiler accepts
- [docs/how-it-works.md](docs/how-it-works.md): the design in plain words, with likely questions
- [docs/decisions.md](docs/decisions.md): what was chosen and why
- [docs/verification.md](docs/verification.md): what was checked, and what was not
