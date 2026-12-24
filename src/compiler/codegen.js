// Turns the typed tree from the checker into a WebAssembly module.
//
// Layout of the generated code:
//   - one function per FUNCTION (no parameters; arguments go through its frame)
//   - one function per FUNCTION_BLOCK (parameter: address of the instance)
//   - one function per PROGRAM, and `scan`, which runs them all once

import { T, alignUp, range, overlay } from './types.js';
import { MEMORY } from './memory.js';
import { encodeModule, printModule } from './wasm.js';

const MATH = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'exp', 'ln', 'log'];
const IMPORTS = [
  { name: 'step', params: ['i32'], results: [] },          // debugger: before a statement
  { name: 'enter', params: ['i32', 'i32'], results: [] },  // debugger: entering a block
  { name: 'leave', params: [], results: [] },
  { name: 'fault', params: ['i32', 'i64'], results: [] },  // a run-time error; does not return
  ...MATH.map((name) => ({ name, params: ['f64'], results: ['f64'] })),
  { name: 'pow', params: ['f64', 'f64'], results: ['f64'] },
].map((i) => ({ module: 'env', ...i }));
const IMPORT = Object.fromEntries(IMPORTS.map((im, i) => [im.name, i]));

// The WebAssembly type that holds a value of an ST type.
export function valueType(t) {
  if (t.k === 'enum') return 'i32';
  if (t.cat === 'real') return t.bits === 32 ? 'f32' : 'f64';
  return t.bits === 64 ? 'i64' : 'i32';
}

function loadOp(t) {
  if (t.k === 'enum') return 'i32.load';
  if (t.cat === 'real') return `${valueType(t)}.load`;
  if (t.bits === 64) return 'i64.load';
  if (t.bits === 32) return 'i32.load';
  return `i32.load${t.bits}_${t.signed ? 's' : 'u'}`;
}

function storeOp(t) {
  if (t.k === 'enum') return 'i32.store';
  if (t.cat === 'real') return `${valueType(t)}.store`;
  if (t.bits === 64) return 'i64.store';
  if (t.bits === 32) return 'i32.store';
  return `i32.store${t.bits}`;
}

const isScalarType = (t) => t.k === 'elem' || t.k === 'enum';

export function generate(program, { debug = true, watchdog = 1_000_000 } = {}) {
  let top = program.end;
  const images = [...program.images];
  const faults = [];
  const functions = [];
  const pouList = [];

  // Room of its own for one place in the code, used to set values aside.
  const scratch = (size) => {
    top = alignUp(top, 8);
    const at = top;
    top += size;
    return at;
  };

  // VAR_TEMP areas are reset from a template on every call.
  const templateFor = (size, temps) => {
    top = alignUp(top, 8);
    const address = top;
    top += size;
    for (const t of temps) images.push({ address: address + t.offset, type: t.type, init: t.init });
    return address;
  };

  const fnIndex = new Map(), fbIndex = new Map();
  let next = IMPORTS.length;
  for (const f of program.functions) fnIndex.set(f, next++);
  for (const b of program.blocks) fbIndex.set(b, next++);

  // ---------------------------------------------------------------- one function

  function compileUnit(unit, { name, kind, lib, params, temps }) {
    const body = [];
    const locals = [];
    const labels = [];
    let statement = -1;
    const emit = (...ins) => body.push(ins);
    const local = (type) => params.length + locals.push(type) - 1;
    const open = (op, result, tag) => { labels.push(tag ?? null); emit(op, result); };
    const close = () => { labels.pop(); emit('end'); };
    const jump = (tag, op = 'br') => emit(op, labels.length - 1 - labels.lastIndexOf(tag));
    const pouId = lib ? -1 : pouList.push({ name, kind }) - 1;

    function fault(code, extra = {}, detail = null) {
      const site = faults.push({ code, statement, ...extra }) - 1;
      emit('i32.const', site);
      if (detail === null) emit('i64.const', 0); else emit('local.get', detail);   // an i64 local
      emit('call', IMPORT.fault);
      emit('unreachable');
    }

    function hook(stmt) {
      if (stmt < 0) return;
      statement = stmt;
      if (debug) { emit('i32.const', stmt); emit('call', IMPORT.step); }
    }

    function watch() {
      emit('global.get', 0); emit('i32.const', 1); emit('i32.sub'); emit('global.set', 0);
      emit('global.get', 0); emit('i32.eqz');
      open('if'); fault('watchdog', { limit: watchdog }); close();
    }

    // -------- places

    // Pushes the address of a place, leaving `offset` to the load or store.
    function address(place) {
      const { base } = place;
      if (base.kind === 'self') emit('local.get', 0);
      else if (base.kind === 'ref') {
        if (base.root === 'self') emit('local.get', 0); else emit('i32.const', 0);
        emit('i32.load', 0, base.at);
      } else emit('i32.const', 0);
      for (const index of place.indices) {
        const type = index.expr.type;
        const narrow = valueType(type) === 'i32';
        const n = local('i64'), t = local('i64');
        value(index.expr);
        if (narrow) emit(type.signed ? 'i64.extend_i32_s' : 'i64.extend_i32_u');
        emit('local.tee', n);
        emit('i64.const', index.lo); emit('i64.sub'); emit('local.tee', t);
        emit('i64.const', index.len); emit('i64.ge_u');
        // A ULINT above the LINT range looks negative here and could wrap back
        // into the array when a negative lower bound is taken away.
        if (!type.signed && !narrow) { emit('local.get', n); emit('i64.const', 0); emit('i64.lt_s'); emit('i32.or'); }
        open('if');
        fault('bounds', { lo: index.lo, hi: index.lo + index.len - 1, unsigned: !type.signed }, n);
        close();
        emit('local.get', t); emit('i32.wrap_i64');
        emit('i32.const', index.stride); emit('i32.mul'); emit('i32.add');
      }
    }

    // Pushes the complete address, offset included.
    function fullAddress(place) {
      address(place);
      if (place.offset) { emit('i32.const', place.offset); emit('i32.add'); }
    }

    const byteOfBit = (place) => ({ offset: place.offset + (place.bit >> 3), bit: place.bit & 7 });

    function read(place) {
      address(place);
      if (place.bit !== null) {
        const { offset, bit } = byteOfBit(place);
        emit('i32.load8_u', 0, offset);
        if (bit) { emit('i32.const', bit); emit('i32.shr_u'); }
        emit('i32.const', 1); emit('i32.and');
      } else emit(loadOp(place.type), 0, place.offset);
    }

    // Stores the value produced by `produce` into a place.
    function write(place, produce) {
      address(place);
      if (place.bit === null) {
        produce();
        emit(storeOp(place.type), 0, place.offset);
        return;
      }
      const { offset, bit } = byteOfBit(place);
      const a = local('i32'), v = local('i32');
      emit('local.set', a);
      produce();
      emit('local.set', v);
      emit('local.get', a);
      emit('local.get', a); emit('i32.load8_u', 0, offset);
      emit('i32.const', ~(1 << bit) & 0xff); emit('i32.and');
      emit('local.get', v); if (bit) { emit('i32.const', bit); emit('i32.shl'); }
      emit('i32.or');
      emit('i32.store8', 0, offset);
    }

    function copy(dstAddress, srcAddress, size) {
      dstAddress();
      srcAddress();
      emit('i32.const', size);
      emit('memory.copy');
    }

    // -------- values

    function constant(t, v) {
      const w = valueType(t);
      if (w === 'f32' || w === 'f64') emit(`${w}.const`, Number(v));
      else emit(`${w}.const`, v);
    }

    // Brings a narrow integer back to its own width.
    function normalise(t) {
      if (t.k !== 'elem' || t.cat === 'real' || t.cat === 'bool' || t.bits >= 32) return;
      if (t.signed) emit(`i32.extend${t.bits}_s`);
      else { emit('i32.const', (1 << t.bits) - 1); emit('i32.and'); }
    }

    function convert(from, to, truncate = false) {
      const a = valueType(from), b = valueType(to);
      const signed = from.k === 'enum' || from.signed;
      if (to.cat === 'bool') {
        if (from.cat === 'bool') return;
        emit(`${a}.const`, 0); emit(`${a}.ne`);
        return;
      }
      if (from.cat === 'real') {
        if (to.cat === 'real') {
          if (a !== b) emit(a === 'f32' ? 'f64.promote_f32' : 'f32.demote_f64');
          return;
        }
        // Round half to even (or cut off for TRUNC), then clamp to the target.
        emit(`${a}.${truncate ? 'trunc' : 'nearest'}`);
        emit(`${b}.trunc_sat_${a}_${to.signed ? 's' : 'u'}`);
        if (to.bits < 32) {
          const [lo, hi] = range(to);
          const v = local('i32');
          emit('local.set', v);
          if (to.signed) {
            emit('i32.const', lo); emit('local.get', v); emit('local.get', v); emit('i32.const', lo); emit('i32.lt_s'); emit('select'); emit('local.set', v);
          }
          emit('i32.const', hi); emit('local.get', v); emit('local.get', v); emit('i32.const', hi); emit(to.signed ? 'i32.gt_s' : 'i32.gt_u'); emit('select');
        }
        return;
      }
      if (to.cat === 'real') {
        emit(`${b}.convert_${a}_${signed ? 's' : 'u'}`);
        return;
      }
      if (a === 'i32' && b === 'i64') emit(signed ? 'i64.extend_i32_s' : 'i64.extend_i32_u');
      else if (a === 'i64' && b === 'i32') emit('i32.wrap_i64');
      normalise(to);
    }

    // Saves a value in a fresh local and returns its number.
    function hold(expr) {
      const slot = local(valueType(expr.type));
      value(expr);
      emit('local.set', slot);
      return slot;
    }

    function value(e) {
      switch (e.op) {
        case 'const': constant(e.type, e.value); break;
        case 'load': read(e.place); break;
        case 'convert': value(e.arg); convert(e.from, e.type); break;
        case 'unary': unary(e); break;
        case 'binary': binary(e); break;
        case 'builtin': builtin(e); break;
        case 'call': call(e); break;
        case 'timeNow': emit('i32.const', MEMORY.TIME); emit('i64.load', 0, 0); break;
        default: throw new Error(`cannot generate ${e.op}`);
      }
    }

    function unary(e) {
      const w = valueType(e.type);
      if (e.operator === 'neg') {
        if (w === 'f32' || w === 'f64') { value(e.arg); emit(`${w}.neg`); return; }
        emit(`${w}.const`, 0); value(e.arg); emit(`${w}.sub`); normalise(e.type);
        return;
      }
      value(e.arg);
      if (e.type.cat === 'bool') emit('i32.eqz');
      else { emit(`${w}.const`, -1); emit(`${w}.xor`); normalise(e.type); }
    }

    function checkDivisor(slot, w) {
      emit('local.get', slot); emit(`${w}.eqz`);
      open('if'); fault('div0'); close();
    }

    function binary(e) {
      const t = e.argType;
      const w = valueType(t);
      const real = w === 'f32' || w === 'f64';
      const sign = t.k === 'enum' || t.signed ? 's' : 'u';
      switch (e.operator) {
        case 'andthen':
          value(e.l); open('if', 'i32'); value(e.r); emit('else'); emit('i32.const', 0); close();
          return;
        case 'orelse':
          value(e.l); open('if', 'i32'); emit('i32.const', 1); emit('else'); value(e.r); close();
          return;
        case 'eq': case 'ne': value(e.l); value(e.r); emit(`${w}.${e.operator}`); return;
        case 'lt': case 'gt': case 'le': case 'ge':
          value(e.l); value(e.r); emit(real ? `${w}.${e.operator}` : `${w}.${e.operator}_${sign}`);
          return;
        case 'and': case 'or': case 'xor': value(e.l); value(e.r); emit(`${w}.${e.operator}`); return;
        case 'add': case 'sub': case 'mul': value(e.l); value(e.r); emit(`${w}.${e.operator}`); normalise(t); return;
        case 'div': {
          if (real) { value(e.l); value(e.r); emit(`${w}.div`); return; }
          const a = hold(e.l), b = hold(e.r);
          checkDivisor(b, w);
          if (sign === 'u') { emit('local.get', a); emit('local.get', b); emit(`${w}.div_u`); return; }
          // MIN / -1 would trap; negating gives the wrapped answer instead.
          emit('local.get', b); emit(`${w}.const`, -1); emit(`${w}.eq`);
          open('if', w);
          emit(`${w}.const`, 0); emit('local.get', a); emit(`${w}.sub`);
          emit('else');
          emit('local.get', a); emit('local.get', b); emit(`${w}.div_s`);
          close();
          normalise(t);
          return;
        }
        case 'mod': {
          const a = hold(e.l), b = hold(e.r);
          emit('local.get', b); emit(`${w}.eqz`);
          open('if', w);
          emit(`${w}.const`, 0);
          emit('else');
          emit('local.get', a); emit('local.get', b); emit(`${w}.rem_${sign}`);
          close();
          return;
        }
        case 'pow':
          value(e.l); if (w === 'f32') emit('f64.promote_f32');
          value(e.r); convert(e.r.type, T.LREAL);
          emit('call', IMPORT.pow);
          if (w === 'f32') emit('f32.demote_f64');
          return;
        case 'timemul': case 'timediv': {
          const divide = e.operator === 'timediv';
          if (t.cat === 'real') {
            value(e.l); emit('f64.convert_i64_s');
            value(e.r); convert(t, T.LREAL);
            emit(divide ? 'f64.div' : 'f64.mul');
            emit('i64.trunc_sat_f64_s');
            return;
          }
          const a = hold(e.l);
          const b = local('i64');
          value(e.r); convert(t, t.signed ? T.LINT : T.ULINT); emit('local.set', b);
          if (divide) checkDivisor(b, 'i64');
          emit('local.get', a); emit('local.get', b); emit(divide ? 'i64.div_s' : 'i64.mul');
          return;
        }
        default: throw new Error(`cannot generate ${e.operator}`);
      }
    }

    // Keeps the smaller (or larger) of the two values in locals a and b.
    function pick(t, a, b, larger) {
      const w = valueType(t);
      emit('local.get', a); emit('local.get', b);
      if (w === 'f32' || w === 'f64') { emit(`${w}.${larger ? 'max' : 'min'}`); return; }
      emit('local.get', a); emit('local.get', b); emit(`${w}.${larger ? 'gt' : 'lt'}_${t.signed ? 's' : 'u'}`);
      emit('select');
    }

    function builtin(e) {
      const t = e.type;
      const w = valueType(t);
      const real = w === 'f32' || w === 'f64';
      const [a0, a1] = e.args;
      switch (e.name) {
        case 'ABS': {
          if (real) { value(a0); emit(`${w}.abs`); return; }
          if (!t.signed) { value(a0); return; }
          const v = hold(a0);
          emit(`${w}.const`, 0); emit('local.get', v); emit(`${w}.sub`);
          emit('local.get', v);
          emit('local.get', v); emit(`${w}.const`, 0); emit(`${w}.lt_s`);
          emit('select');
          normalise(t);
          return;
        }
        case 'SQRT': value(a0); emit(`${w}.sqrt`); return;
        case 'SIN': case 'COS': case 'TAN': case 'ASIN': case 'ACOS': case 'ATAN': case 'EXP': case 'LN': case 'LOG':
          value(a0); if (w === 'f32') emit('f64.promote_f32');
          emit('call', IMPORT[e.name.toLowerCase()]);
          if (w === 'f32') emit('f32.demote_f64');
          return;
        case 'TRUNC': value(a0); convert(a0.type, t, true); return;
        case 'MIN': case 'MAX': {
          let acc = hold(a0);
          for (const arg of e.args.slice(1)) {
            const b = hold(arg);
            pick(t, acc, b, e.name === 'MAX');
            acc = local(w);
            emit('local.set', acc);
          }
          emit('local.get', acc);
          return;
        }
        case 'LIMIT': {
          const lo = hold(a0), v = hold(a1), hi = hold(e.args[2]);
          pick(t, v, lo, true);
          const m = local(w);
          emit('local.set', m);
          pick(t, m, hi, false);
          return;
        }
        case 'SEL': {
          const g = hold(a0), in0 = hold(a1), in1 = hold(e.args[2]);
          emit('local.get', in1); emit('local.get', in0); emit('local.get', g); emit('select');
          return;
        }
        case 'MUX': {
          const k = local('i32');
          value(a0); convert(a0.type, T.DINT); emit('local.set', k);
          const shown = local('i64');
          const choices = e.args.slice(1).map(hold);
          emit('local.get', k); emit('i32.const', choices.length); emit('i32.ge_u');
          open('if'); emit('local.get', k); emit('i64.extend_i32_s'); emit('local.set', shown); fault('mux', {}, shown); close();
          let acc = choices[0];
          for (let i = 1; i < choices.length; i++) {
            emit('local.get', choices[i]); emit('local.get', acc); emit('local.get', k); emit('i32.const', i); emit('i32.eq'); emit('select');
            acc = local(w);
            emit('local.set', acc);
          }
          emit('local.get', acc);
          return;
        }
        case 'SHL': case 'SHR': case 'ROL': case 'ROR': return shift(e);
        default: throw new Error(`cannot generate ${e.name}`);
      }
    }

    function shift(e) {
      const t = e.type;
      const w = valueType(t);
      const bits = t.bits;
      const v = local(w), n = local('i32');
      value(e.args[0]);
      if (bits < 32) { emit('i32.const', (1 << bits) - 1); emit('i32.and'); }
      emit('local.set', v);
      const wideCount = valueType(e.args[1].type) === 'i64';
      value(e.args[1]); if (wideCount) emit('i32.wrap_i64');
      emit('local.set', n);
      const count = () => { emit('local.get', n); if (w === 'i64') emit('i64.extend_i32_u'); };
      if (e.name === 'SHL' || e.name === 'SHR') {
        // Shifting by the width or more leaves nothing.
        emit('local.get', n); emit('i32.const', bits); emit('i32.ge_u');
        open('if', w);
        emit(`${w}.const`, 0);
        emit('else');
        emit('local.get', v); count(); emit(e.name === 'SHL' ? `${w}.shl` : `${w}.shr_u`);
        close();
      } else if (bits >= 32) {
        emit('local.get', v); count(); emit(e.name === 'ROL' ? `${w}.rotl` : `${w}.rotr`);
      } else {
        emit('local.get', n); emit('i32.const', bits - 1); emit('i32.and'); emit('local.set', n);
        emit('local.get', v); emit('local.get', n); emit(e.name === 'ROL' ? 'i32.shl' : 'i32.shr_u');
        emit('local.get', v); emit('i32.const', bits); emit('local.get', n); emit('i32.sub'); emit(e.name === 'ROL' ? 'i32.shr_u' : 'i32.shl');
        emit('i32.or');
      }
      if (t.bits < 32) {
        if (t.signed) emit(`i32.extend${bits}_s`);
        else { emit('i32.const', (1 << bits) - 1); emit('i32.and'); }
      }
    }

    function call(e) {
      const f = e.fn;
      // Evaluate every argument before touching the callee's frame.
      const args = e.args.map((arg, i) => {
        if (arg.value) return { ...arg, slot: hold(arg.value) };
        const slot = local('i32');
        if (!arg.byRef && i < e.args.length - 1) {
          // A later argument may change this variable, so keep a copy from now.
          const kept = scratch(arg.param.type.size);
          copy(() => emit('i32.const', kept), () => fullAddress(arg.place), arg.param.type.size);
          emit('i32.const', kept);
        } else fullAddress(arg.place);
        emit('local.set', slot);
        return { ...arg, slot };
      });
      copy(() => emit('i32.const', f.address), () => emit('i32.const', f.template), f.size);
      for (const { param, slot, byRef, value: v } of args) {
        if (byRef) { emit('i32.const', 0); emit('local.get', slot); emit('i32.store', 0, param.offset); }
        else if (v) { emit('i32.const', 0); emit('local.get', slot); emit(storeOp(param.type), 0, param.offset); }
        else copy(() => emit('i32.const', param.offset), () => emit('local.get', slot), param.type.size);
      }
      emit('call', fnIndex.get(f));
      const result = local(valueType(f.ret.type));
      emit('i32.const', 0); emit(loadOp(f.ret.type), 0, f.ret.offset); emit('local.set', result);
      // Working out where an output goes (a[f(1)]) may call this function again
      // and overwrite its frame, so take the outputs out of it first.
      const kept = e.outputs.map((out) => {
        const { type } = out.param;
        if (isScalarType(type)) {
          const slot = local(valueType(type));
          emit('i32.const', 0); emit(loadOp(type), 0, out.param.offset); emit('local.set', slot);
          return { out, slot };
        }
        const address = scratch(type.size);
        copy(() => emit('i32.const', address), () => emit('i32.const', out.param.offset), type.size);
        return { out, address };
      });
      for (const { out, slot, address } of kept) {
        if (slot === undefined) copy(() => fullAddress(out.place), () => emit('i32.const', address), out.param.type.size);
        else store(out, () => emit('local.get', slot));
      }
      emit('local.get', result);
    }

    // Copies an output of a block to the caller's variable.
    function copyOut(out, base, offset) {
      const { param, place } = out;
      if (!isScalarType(param.type)) {
        copy(() => fullAddress(place), () => { base(); emit('i32.const', offset); emit('i32.add'); }, param.type.size);
        return;
      }
      store(out, () => { base(); emit(loadOp(param.type), 0, offset); });
    }

    // Writes the output value pushed by `produce`, converted to fit.
    function store({ param, place, negated }, produce) {
      write(place, () => {
        produce();
        if (negated) emit('i32.eqz');
        else if (param.type.k === 'elem' && param.type !== place.type) convert(param.type, place.type);
      });
    }

    // -------- statements

    function statements(list) {
      for (const s of list) execute(s);
    }

    function execute(s) {
      if (s.op === 'while') { loopWhile(s); return; }
      if (s.op === 'repeat') { loopRepeat(s); return; }
      hook(s.stmt);
      switch (s.op) {
        case 'assign': write(s.place, () => value(s.value)); break;
        case 'copy': copy(() => fullAddress(s.dst), () => fullAddress(s.src), s.size); break;
        case 'eval': value(s.expr); emit('drop'); break;
        case 'if': conditional(s); break;
        case 'case': choose(s); break;
        case 'for': loopFor(s); break;
        case 'exit': jump('exit'); break;
        case 'continue': jump('continue'); break;
        case 'return': jump('return'); break;
        case 'fbcall': blockCall(s); break;
        default: throw new Error(`cannot generate ${s.op}`);
      }
    }

    function conditional(s) {
      let depth = 0;
      s.branches.forEach((branch, i) => {
        if (i > 0) { emit('else'); hook(branch.stmt); }
        value(branch.cond);
        open('if');
        depth++;
        statements(branch.body);
      });
      if (s.else) { emit('else'); statements(s.else); }
      while (depth--) close();
    }

    function choose(s) {
      const t = s.selector.type;
      const w = valueType(t);
      const sign = t.k === 'enum' || t.signed ? 's' : 'u';
      const v = hold(s.selector);
      let depth = 0;
      s.clauses.forEach((clause, i) => {
        if (i > 0) emit('else');
        clause.ranges.forEach(([lo, hi], k) => {
          emit('local.get', v); emit(`${w}.const`, lo);
          if (lo === hi) emit(`${w}.eq`);
          else {
            emit(`${w}.ge_${sign}`);
            emit('local.get', v); emit(`${w}.const`, hi); emit(`${w}.le_${sign}`);
            emit('i32.and');
          }
          if (k > 0) emit('i32.or');
        });
        if (!clause.ranges.length) emit('i32.const', 0);
        open('if');
        depth++;
        statements(clause.body);
      });
      if (s.else) { if (depth) emit('else'); statements(s.else); }
      while (depth--) close();
    }

    function loopWhile(s) {
      open('block', null, 'exit');
      open('loop', null, 'top');
      hook(s.stmt);
      value(s.cond); emit('i32.eqz'); jump('exit', 'br_if');
      open('block', null, 'continue');
      statements(s.body);
      close();
      statement = s.stmt;
      watch();
      jump('top');
      close();
      close();
    }

    function loopRepeat(s) {
      open('block', null, 'exit');
      open('loop', null, 'top');
      open('block', null, 'continue');
      statements(s.body);
      close();
      hook(s.stmt);
      value(s.until); jump('exit', 'br_if');
      watch();
      jump('top');
      close();
      close();
    }

    function loopFor(s) {
      const t = s.type;
      const signed = t.signed;
      const widen = () => { if (valueType(t) === 'i32') emit(signed ? 'i64.extend_i32_s' : 'i64.extend_i32_u'); };
      const counter = () => { read(s.counter); widen(); };
      // Read bounds before the counter changes; they may mention it.
      const from = hold(s.from);
      const end = local('i64'), step = local('i64');
      value(s.to); widen(); emit('local.set', end);
      value(s.step); emit('local.set', step);
      write(s.counter, () => emit('local.get', from));
      const lt = signed ? 'i64.lt_s' : 'i64.lt_u', gt = signed ? 'i64.gt_s' : 'i64.gt_u';
      const upward = () => { emit('local.get', step); emit('i64.const', 0); emit('i64.gt_s'); };
      open('block', null, 'exit');
      open('loop', null, 'top');
      // past the end?
      counter(); emit('local.get', end); emit(gt);
      counter(); emit('local.get', end); emit(lt);
      upward(); emit('select');
      jump('exit', 'br_if');
      open('block', null, 'continue');
      statements(s.body);
      close();
      statement = s.stmt;
      // Is there room for another step? If not, take it and leave, so that the
      // counter cannot wrap round and run for ever.
      const distance = local('i64'), size = local('i64');
      emit('local.get', end); counter(); emit('i64.sub');
      counter(); emit('local.get', end); emit('i64.sub');
      upward(); emit('select'); emit('local.set', distance);
      emit('local.get', step);
      emit('i64.const', 0); emit('local.get', step); emit('i64.sub');
      upward(); emit('select'); emit('local.set', size);
      const last = local('i32');
      emit('local.get', distance); emit('local.get', size); emit('i64.lt_u'); emit('local.set', last);
      write(s.counter, () => {
        counter(); emit('local.get', step); emit('i64.add');
        if (valueType(t) === 'i32') { emit('i32.wrap_i64'); normalise(t); }
      });
      emit('local.get', last); jump('exit', 'br_if');
      watch();
      jump('top');
      close();
      close();
    }

    function blockCall(s) {
      const inst = local('i32');
      fullAddress(s.instance);
      emit('local.set', inst);
      const self = () => emit('local.get', inst);
      for (const { param, value: v, place } of s.inputs) {
        if (v) { self(); value(v); emit(storeOp(param.type), 0, param.offset); }
        else copy(() => { self(); emit('i32.const', param.offset); emit('i32.add'); }, () => fullAddress(place), param.type.size);
      }
      for (const { param, place } of s.inouts) {
        self(); fullAddress(place); emit('i32.store', 0, param.offset);
      }
      self();
      emit('call', fbIndex.get(s.fb));
      for (const out of s.outputs) copyOut(out, self, out.param.offset);
    }

    // -------- the function itself

    const self = () => { if (kind === 'function_block') emit('local.get', 0); else emit('i32.const', 0); };
    if (temps) copy(() => { self(); emit('i32.const', temps.offset); emit('i32.add'); }, () => emit('i32.const', temps.template), temps.size);
    if (debug && !lib) { emit('i32.const', pouId); self(); emit('call', IMPORT.enter); }
    open('block', null, 'return');
    statements(unit);
    close();
    if (debug && !lib) emit('call', IMPORT.leave);
    return { name, params, results: [], locals, body, pouId };
  }

  // ---------------------------------------------------------------- module

  for (const f of program.functions) {
    functions.push(compileUnit(f.body, { name: f.name, kind: 'function', lib: f.lib, params: [] }));
  }
  for (const b of program.blocks) {
    let temps = null;
    if (b.temps) {
      const list = b.fields.filter((f) => f.section === 'temp' && !f.constant).map((f) => ({ offset: f.offset - b.temps.offset, type: f.type, init: f.init }));
      temps = { offset: b.temps.offset, size: b.temps.size, template: templateFor(b.temps.size, list) };
    }
    functions.push(compileUnit(b.body, { name: b.name, kind: 'function_block', lib: b.lib, params: ['i32'], temps }));
  }
  const programIndexes = [];
  for (const p of program.programs) {
    let temps = null;
    if (p.temps) {
      const list = p.temps.symbols.map((s) => ({ offset: s.offset - p.temps.address, type: s.type, init: s.init }));
      temps = { offset: p.temps.address, size: p.temps.size, template: templateFor(p.temps.size, list) };
    }
    programIndexes.push(IMPORTS.length + functions.length);
    functions.push(compileUnit(p.body, { name: p.name, kind: 'program', lib: false, params: [], temps }));
  }
  const scanIndex = IMPORTS.length + functions.length;
  functions.push({
    name: 'scan', params: [], results: [], locals: [],
    body: [['i32.const', watchdog], ['global.set', 0], ...programIndexes.map((i) => ['call', i])],
  });

  const image = initialMemory(images, top);
  let first = 0, last = image.length;
  while (last > 0 && image[last - 1] === 0) last--;
  while (first < last && image[first] === 0) first++;
  if (top > MEMORY.MAX_BYTES) throw new RangeError('program needs too much memory');

  const module = {
    imports: IMPORTS,
    functions,
    globals: [{ type: 'i32', init: watchdog }],
    pages: Math.max(1, Math.ceil(top / MEMORY.PAGE)),
    exports: [{ name: 'memory', kind: 'memory', index: 0 }, { name: 'scan', kind: 'func', index: scanIndex }],
    data: { offset: first, bytes: image.subarray(first, last) },
  };
  return { wasm: encodeModule(module), wat: () => printModule(module), faults, pous: pouList };
}

// The starting contents of memory.
function initialMemory(images, size) {
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);

  function scalar(address, t, v) {
    if (t.k === 'enum') { view.setInt32(address, Number(v), true); return; }
    if (t.cat === 'real') { if (t.bits === 32) view.setFloat32(address, Number(v), true); else view.setFloat64(address, Number(v), true); return; }
    let n = BigInt.asUintN(64, BigInt(v));
    for (let i = 0; i < t.size; i++) { view.setUint8(address + i, Number(n & 0xffn)); n >>= 8n; }
  }

  function write(address, t, init, bit) {
    if (t.k === 'elem' || t.k === 'enum') {
      const v = init ?? (t.k === 'enum' ? t.default : t.cat === 'real' ? 0 : 0n);
      if (bit !== undefined && bit !== null) { if (v) bytes[address] |= 1 << bit; return; }
      scalar(address, t, v);
    } else if (t.k === 'array') {
      for (let i = 0; i < t.count; i++) write(address + i * t.stride, t.elem, overlay(t.elemInit, init?.[i]));
    } else if (t.k === 'struct' || t.k === 'fb') {
      const own = init;
      for (const f of t.fields) {
        if (f.byRef || f.constant) continue;   // a constant of a block is not part of its instances
        write(address + f.offset, f.type, overlay(f.init, own?.get(f.upper)));
      }
    }
  }

  for (const { address, type, init, bit } of images) write(address, type, init, bit);
  return bytes;
}
