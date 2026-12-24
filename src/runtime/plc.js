// Runs a compiled program the way a PLC does: one scan at a time, with inputs
// written before the scan and outputs read after it.

import { MEMORY } from '../compiler/memory.js';
import { readValue, writeScalar, readScalar } from './values.js';

export class PlcFault extends Error {
  constructor(message, line, pou) {
    super(line ? `${message} (line ${line}${pou ? `, in ${pou}` : ''})` : message);
    this.name = 'PlcFault';
    this.line = line;
    this.pou = pou;
  }
}

const AREA_SIZE = { X: 1, B: 1, W: 2, D: 4, L: 8 };
const AREA_TYPE = { X: 'BOOL', B: 'BYTE', W: 'WORD', D: 'DWORD', L: 'LWORD' };

export function parseAddress(text) {
  const m = /^%([IQM])([XBWDL]?)(\d+)(?:\.(\d+))?$/i.exec(text);
  if (!m) throw new Error(`not an address: ${text}`);
  const area = m[1].toUpperCase(), size = (m[2] || 'X').toUpperCase();
  return { area, size, address: MEMORY[area] + Number(m[3]) * AREA_SIZE[size], bit: size === 'X' ? Number(m[4] ?? 0) : null };
}

// A direct address and the variable declared at it are one thing to force, so
// both are keyed by where they are in memory.
const keyOf = (target) => {
  if (typeof target === 'string' && !target.startsWith('%')) return target.toUpperCase();
  const { address, bit } = typeof target === 'string' ? parseAddress(target) : target;
  return `@${address}.${bit ?? ''}`;
};

export class Plc {
  static async create(compiled) {
    const plc = new Plc(compiled);
    const { instance } = await WebAssembly.instantiate(compiled.wasm, { env: plc.imports() });
    plc.exports = instance.exports;
    plc.initial = new Uint8Array(plc.exports.memory.buffer).slice();
    return plc;
  }

  constructor(compiled) {
    this.meta = compiled.meta;
    this.hooks = { step: null, enter: null, leave: null };
    this.time = 0;
    this.scans = 0;
    this.fault = null;
    this.forces = new Map();
  }

  imports() {
    return {
      step: (id) => this.hooks.step?.(id),
      enter: (pou, self) => this.hooks.enter?.(pou, self),
      leave: () => this.hooks.leave?.(),
      fault: (site, detail) => { throw this.faultAt(site, detail); },
      sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
      exp: Math.exp, ln: Math.log, log: Math.log10, pow: Math.pow,
    };
  }

  faultAt(site, detail) {
    const f = this.meta.faults[site];
    const where = this.meta.statements[f.statement];
    const message = {
      div0: 'division by zero',
      // The index arrives as 64 bits; an unsigned one is shown as written.
      bounds: `index ${f.unsigned ? BigInt.asUintN(64, detail) : detail} is outside ${f.lo}..${f.hi}`,
      watchdog: `watchdog: the scan looped more than ${f.limit} times`,
      mux: `MUX has no input number ${detail}`,
    }[f.code];
    return new PlcFault(message, where?.line, where?.pou);
  }

  get bytes() { return new Uint8Array(this.exports.memory.buffer); }
  get view() { return new DataView(this.exports.memory.buffer); }

  reset() {
    this.bytes.set(this.initial);
    this.time = 0;
    this.scans = 0;
    this.fault = null;
  }

  // Moves the clock on and applies forced values; what follows is one scan.
  begin(dt) {
    if (this.fault) throw this.fault;
    this.time += dt;
    this.view.setBigInt64(MEMORY.TIME, BigInt(Math.round(this.time)), true);
    this.applyForces();
  }

  // Runs the compiled code once. A fault stops the PLC until reset.
  execute() {
    try {
      this.exports.scan();
    } catch (e) {
      if (e instanceof PlcFault) this.fault = e;
      else if (e instanceof WebAssembly.RuntimeError) this.fault = new PlcFault(`the program crashed: ${e.message}`);
      else throw e;
      throw this.fault;
    }
  }

  end() {
    this.applyForces();
    this.scans++;
  }

  scan(dt = 10) {
    this.begin(dt);
    this.execute();
    this.end();
  }

  // ---------------------------------------------------------------- variables

  // "Main.pumps[2].running", "counter" (a global) or "Main.x.3".
  resolve(path) {
    const parts = path.match(/[^.[\]]+|\[[^\]]*\]/g);
    const same = (a, b) => a.toUpperCase() === b.toUpperCase();
    let i = 0;
    const program = this.meta.programs.find((p) => same(p.name, parts[0]));
    const fn = this.meta.functions.find((f) => same(f.name, parts[0]));
    let list = this.meta.globals;
    if (program && parts.length > 1) { list = program.vars; i = 1; } else if (fn && parts.length > 1) { list = fn.vars; i = 1; }
    const root = list.find((v) => same(v.name, parts[i]));
    if (!root) throw new Error(`no variable '${path}'`);
    let { address, type, bit } = root;
    if (root.byRef) address = this.view.getUint32(address, true);
    for (i++; i < parts.length; i++) {
      const part = parts[i];
      if (part.startsWith('[')) {
        const indices = part.slice(1, -1).split(',').map(Number);
        let stride = type.stride * type.dims.reduce((n, d) => n * (d.hi - d.lo + 1), 1);
        indices.forEach((index, k) => {
          const { lo, hi } = type.dims[k];
          if (index < lo || index > hi) throw new Error(`index ${index} is outside ${lo}..${hi}`);
          stride /= hi - lo + 1;
          address += (index - lo) * stride;
        });
        type = type.elem;
      } else if (/^\d+$/.test(part)) {
        bit = Number(part);
        type = { k: 'elem', name: 'BOOL' };
      } else {
        const field = type.fields?.find((f) => same(f.name, part));
        if (!field) throw new Error(`no variable '${path}'`);
        address += field.offset;
        if (field.byRef) address = this.view.getUint32(address, true);
        type = field.type;
      }
    }
    return { address, type, bit };
  }

  read(path) {
    const { address, type, bit } = this.resolve(path);
    return readValue(this.view, address, type, bit);
  }

  write(path, value) {
    const { address, type, bit } = this.resolve(path);
    writeScalar(this.view, address, type, value, bit);
  }

  readDirect(text) {
    const a = parseAddress(text);
    return readScalar(this.view, a.address, { k: 'elem', name: AREA_TYPE[a.size] }, a.bit);
  }

  writeDirect(text, value) {
    const a = parseAddress(text);
    writeScalar(this.view, a.address, { k: 'elem', name: AREA_TYPE[a.size] }, value, a.bit);
  }

  // A target is a path, a direct address, or a place as resolve() returns it.
  apply(target, value) {
    if (typeof target !== 'string') writeScalar(this.view, target.address, target.type, value, target.bit);
    else if (target.startsWith('%')) this.writeDirect(target, value);
    else this.write(target, value);
  }

  // Forced values are written before and after every scan, as on a real PLC.
  force(target, value) {
    this.forces.set(keyOf(target), { target, value });
    this.apply(target, value);
  }

  unforce(target) { this.forces.delete(keyOf(target)); }

  forced(target) { return this.forces.get(keyOf(target))?.value; }

  applyForces() {
    for (const { target, value } of this.forces.values()) this.apply(target, value);
  }
}
