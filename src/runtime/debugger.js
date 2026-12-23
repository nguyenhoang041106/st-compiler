// Breakpoints and stepping without pausing WebAssembly, which cannot be done
// from JavaScript. Memory is copied before each scan. To stop before the n-th
// statement, the copy is restored and the scan is run again until the program
// reports its n-th statement, and an exception leaves the module there. A scan
// is deterministic, so the replay arrives in exactly the same state.

class Pause {}

export class Debugger {
  constructor(plc) {
    if (!plc.meta.debug) throw new Error('the program must be compiled with debug: true');
    this.plc = plc;
    this.breakpoints = new Set();   // statement numbers
    this.clear();
  }

  clear() {
    this.paused = null;             // where execution stands, or null between scans
    this.snapshot = null;
    this.position = 0;              // statements reported so far in this scan
    this.edits = [];                // changes made while paused, replayed with the scan
  }

  reset() {
    this.clear();
    this.plc.reset();
  }

  // Returns the lines the breakpoints ended up on.
  setBreakpoints(lines) {
    const statements = this.plc.meta.statements;
    const bound = new Set();
    this.breakpoints = new Set();
    for (const line of lines) {
      let best = null;
      for (const s of statements) if (s.line >= line && (best === null || s.line < best)) best = s.line;
      if (best === null) continue;
      bound.add(best);
      // The first statement on the line in each block that has one there.
      const seen = new Set();
      statements.forEach((s, id) => {
        if (s.line !== best || seen.has(s.pou)) return;
        seen.add(s.pou);
        this.breakpoints.add(id);
      });
    }
    return [...bound].sort((a, b) => a - b);
  }

  // Each of these returns where execution stopped, or null if the scan finished.
  // `dt` is used only when a new scan starts.
  run(dt = 10) { return this.advance(dt, () => false); }
  stepInto(dt = 10) { return this.advance(dt, () => true); }
  stepOver(dt = 10) {
    const depth = this.paused?.stack.length ?? 1;
    return this.advance(dt, (now) => now <= depth);
  }
  stepOut(dt = 10) {
    const depth = this.paused?.stack.length ?? 1;
    return this.advance(dt, (now) => now < depth);
  }

  advance(dt, wanted) {
    const plc = this.plc;
    if (this.paused) {
      plc.bytes.set(this.snapshot);
    } else {
      plc.begin(dt);
      this.snapshot = plc.bytes.slice();
      this.position = 0;
      this.edits = [];
    }

    const stack = [];
    let count = 0, stop = null;
    plc.hooks.enter = (pou, self) => stack.push({ pou: plc.meta.pous[pou].name, self: self >>> 0, line: null, col: null });
    plc.hooks.leave = () => stack.pop();
    plc.hooks.step = (id) => {
      count++;
      const s = plc.meta.statements[id];
      const top = stack[stack.length - 1];
      top.line = s.line;
      top.col = s.col;
      for (const edit of this.edits) if (edit.at === count) plc.apply(edit.path, edit.value);
      if (count > this.position && (this.breakpoints.has(id) || wanted(stack.length))) {
        stop = { line: s.line, col: s.col, pou: s.pou, statement: id, stack: stack.map((f) => ({ ...f })) };
        throw new Pause();
      }
    };

    try {
      plc.execute();
    } catch (e) {
      if (!(e instanceof Pause)) {
        this.paused = null;         // a fault: the PLC is stopped until reset
        throw e;
      }
      this.position = count;
      this.paused = stop;
      return stop;
    } finally {
      plc.hooks = { step: null, enter: null, leave: null };
    }
    this.paused = null;
    plc.end();
    return null;
  }

  // Changing a value while paused has to survive the next replay.
  write(path, value) {
    this.plc.apply(path, value);
    if (this.paused) this.edits.push({ at: this.position, path, value });
  }

  force(path, value) {
    this.plc.force(path, value);
    if (this.paused) this.edits.push({ at: this.position, path, value });
  }

  unforce(path) { this.plc.unforce(path); }
}
