// Holds one program, its PLC, its debugger and the machine it drives, and moves
// them through time. No page code here, so it can be tested without a browser.

import { compile } from '../compiler/index.js';
import { Plc } from '../runtime/plc.js';
import { Debugger } from '../runtime/debugger.js';
import { connect } from '../machines/base.js';

export const SCAN_MS = 10;
const MOST_SCANS_PER_TICK = 100;   // after a hidden tab, carry on instead of racing to catch up
const SLICE_MS = 50;               // then the page gets a turn, however far behind the scans are

export class Session {
  constructor() {
    this.example = null;
    this.plc = null;
    this.debug = null;
    this.machine = null;
    this.compiled = null;
    this.state = 'empty';          // empty, ready, running, stopped, paused, fault
    this.fault = null;
    this.lines = [];               // the breakpoint lines asked for
    this.owed = 0;                 // machine time not yet turned into scans
  }

  get where() { return this.debug?.paused ?? null; }

  // Compiles and, if that works, starts afresh with the new program.
  async load(example, source) {
    const compiled = compile(source);
    if (!compiled.ok) return compiled;
    const plc = await Plc.create(compiled);
    this.example = example;
    this.compiled = compiled;
    this.plc = plc;
    this.debug = new Debugger(plc);
    this.debug.setBreakpoints(this.lines);
    this.restart();
    return compiled;
  }

  restart() {
    this.machine = this.example.machine?.create() ?? null;
    this.state = 'ready';
    this.fault = null;
    this.owed = 0;
  }

  reset() {
    if (!this.plc) return;
    this.plc.forces.clear();
    this.debug.reset();
    this.restart();
  }

  // Returns the lines the breakpoints landed on.
  setBreakpoints(lines) {
    this.lines = [...lines];
    if (!this.debug) return this.lines;
    this.lines = this.debug.setBreakpoints(lines);
    return this.lines;
  }

  run() {
    if (!this.plc || this.state === 'fault') return;
    const resuming = this.state === 'paused';
    this.state = 'running';
    // Finish the scan that is stopped part way before time goes on.
    if (resuming) this.advance('run');
  }

  pause() {
    if (this.state === 'running') this.state = 'stopped';
  }

  tick(ms) {
    if (this.state !== 'running') return;
    this.owed = Math.min(this.owed + ms, MOST_SCANS_PER_TICK * SCAN_MS);
    const began = performance.now();
    while (this.owed >= SCAN_MS && this.state === 'running') {
      this.owed -= SCAN_MS;
      this.advance('run');
      // Slow scans make machine time run slow, not the buttons.
      if (performance.now() - began > SLICE_MS) this.owed = 0;
    }
  }

  stepInto() { this.step('stepInto'); }
  stepOver() { this.step('stepOver'); }
  stepOut() { this.step('stepOut'); }
  stepScan() { this.step('run'); }

  step(how) {
    if (!this.plc || this.state === 'fault') return;
    this.state = 'stopped';
    this.advance(how);
  }

  // One debugger command. The machine supplies inputs when a scan begins and
  // moves when it ends; in between it stands still.
  advance(how) {
    try {
      if (!this.debug.paused && this.machine) connect(this.plc, this.machine);
      const where = this.debug[how](SCAN_MS);
      if (where) {
        this.state = 'paused';
        this.owed = 0;
        return;
      }
      this.machine?.step(SCAN_MS, (address) => this.plc.readDirect(address));
      if (this.state === 'paused') this.state = 'stopped';
    } catch (e) {
      if (e !== this.plc.fault) throw e;
      this.state = 'fault';
      this.fault = e;
    }
  }

  force(target, value) {
    this.debug.force(target, value);
  }

  unforce(target) {
    this.debug.unforce(target);
  }

  write(target, value) {
    this.debug.write(target, value);
  }

  // What the program calls the variable at a direct address, if anything.
  nameAt(address) {
    const wanted = address.toUpperCase();
    for (const list of [...this.compiled.meta.programs.map((p) => p.vars), this.compiled.meta.globals]) {
      const found = list.find((v) => v.located === wanted);
      if (found) return found.name;
    }
    return null;
  }
}
