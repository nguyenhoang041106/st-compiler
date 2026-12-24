// The watch table: every variable with its live value. Arrays, structures and
// blocks open like folders. A value can be written or forced.

import { h, text, attr } from './dom.js';
import { readValue } from '../runtime/values.js';

const elementSize = (type) => type.k === 'array' ? type.stride : 0;

export function formatValue(value, type) {
  if (type.k === 'elem') {
    if (type.name === 'BOOL') return value ? 'TRUE' : 'FALSE';
    if (type.name === 'TIME') return formatTime(value);
    if (type.name === 'REAL' || type.name === 'LREAL') {
      if (!Number.isFinite(value)) return String(value);
      const short = Number(value.toPrecision(type.name === 'REAL' ? 7 : 12));
      return Number.isInteger(short) ? `${short}.0` : String(short);
    }
    if (/^(BYTE|WORD|DWORD|LWORD)$/.test(type.name)) return `16#${value.toString(16).toUpperCase()}`;
  }
  return String(value);
}

export function formatTime(ms) {
  if (ms === 0) return 'T#0ms';
  const sign = ms < 0 ? '-' : '';
  let rest = Math.abs(ms), out = '';
  for (const [unit, size] of [['d', 86400000], ['h', 3600000], ['m', 60000], ['s', 1000], ['ms', 1]]) {
    if (rest >= size) { out += `${Math.floor(rest / size)}${unit}`; rest %= size; }
  }
  return `T#${sign}${out}`;
}

// Turns what was typed into a value of the type, or throws.
export function parseValue(typed, type) {
  const t = typed.trim();
  if (type.k === 'enum') {
    const found = type.values.find((v) => v.name.toUpperCase() === t.toUpperCase());
    if (!found) throw new Error(`type one of: ${type.values.map((v) => v.name).join(', ')}`);
    return found.name;
  }
  if (type.name === 'BOOL') {
    if (/^(true|1|on)$/i.test(t)) return true;
    if (/^(false|0|off)$/i.test(t)) return false;
    throw new Error('type TRUE or FALSE');
  }
  if (type.name === 'TIME') {
    const signed = t.replace(/^(t|time)#/i, '').replace(/_/g, '');
    const body = signed.replace(/^-/, '');
    const parts = [...body.matchAll(/(\d+(?:\.\d+)?)(ms|d|h|m|s)/gi)];
    if (!parts.length || parts.map((p) => p[0]).join('') !== body) throw new Error('type a time such as T#2s500ms');
    const total = parts.reduce((sum, p) => sum + Number(p[1]) * { d: 86400000, h: 3600000, m: 60000, s: 1000, ms: 1 }[p[2].toLowerCase()], 0);
    return body === signed ? total : -total;
  }
  const plain = t.replace(/_/g, '').replace(/^(16|8|2)#/, (m, base) => ({ 16: '0x', 8: '0o', 2: '0b' })[base]);
  if (type.name === 'REAL' || type.name === 'LREAL') {
    const n = Number(plain);
    if (plain === '' || Number.isNaN(n)) throw new Error('type a number');
    return n;
  }
  if (!/^-?(0x[0-9a-f]+|0o[0-7]+|0b[01]+|\d+)$/i.test(plain)) throw new Error('type a whole number');
  const n = plain.startsWith('-') ? -BigInt(plain.slice(1)) : BigInt(plain);
  const bits = { SINT: 8, USINT: 8, BYTE: 8, INT: 16, UINT: 16, WORD: 16, DINT: 32, UDINT: 32, DWORD: 32, LINT: 64, ULINT: 64, LWORD: 64 }[type.name];
  const signed = /^(SINT|INT|DINT|LINT)$/.test(type.name);
  const lo = signed ? -(1n << BigInt(bits - 1)) : 0n, hi = (1n << BigInt(signed ? bits - 1 : bits)) - 1n;
  if (n < lo || n > hi) throw new Error(`${type.name} holds ${lo} to ${hi}`);
  return bits === 64 ? n : Number(n);
}

export function createWatch(root, session, changed) {
  const open = new Set();
  let rows = [], shape = '';

  const scalar = (type) => type.k === 'elem' || type.k === 'enum';

  // A node of the table. A VAR_IN_OUT holds the address of another variable,
  // which is zero until the first call, so where it points is looked up at the
  // moment of use.
  function place(name, type, bit, at, byRef = false, parent = null) {
    const pointer = () => session.plc.view.getUint32(at(), true);
    return {
      name, type, bit,
      get address() { return byRef ? pointer() : at(); },
      get unknown() { return (parent?.unknown ?? false) || (byRef && pointer() === 0); },
    };
  }

  // The variables to list: the block execution is paused in, then programs, then globals.
  function sections() {
    const meta = session.compiled.meta;
    const variable = (v) => place(v.name, v.type, v.bit, () => v.address, v.byRef);
    const out = [];
    const frame = session.where?.stack.at(-1);
    if (frame) {
      const block = meta.blocks.find((b) => b.name === frame.pou);
      const fn = meta.functions.find((f) => f.name === frame.pou);
      if (block) {
        out.push({ title: `Inside ${frame.pou}`, vars: block.type.fields.map((f) => variable({ ...f, address: frame.self + f.offset })) });
      } else if (fn) {
        out.push({ title: `Inside ${frame.pou}`, vars: fn.vars.map(variable) });
      }
    }
    for (const p of meta.programs) out.push({ title: p.name, vars: p.vars.map(variable) });
    if (meta.globals.length) out.push({ title: 'Globals', vars: meta.globals.map(variable) });
    return out;
  }

  function children(node) {
    const { type } = node;
    if (type.k === 'struct' || type.k === 'fb') {
      return type.fields.map((f) => place(f.name, f.type, null, () => node.address + f.offset, f.byRef, node));
    }
    // An array lists its elements flat, labelled with all their indexes.
    const total = type.dims.reduce((n, d) => n * (d.hi - d.lo + 1), 1);
    return Array.from({ length: Math.min(total, 200) }, (_, i) => {
      let rest = i;
      const index = [...type.dims].reverse().map((d) => {
        const len = d.hi - d.lo + 1;
        const at = d.lo + (rest % len);
        rest = Math.floor(rest / len);
        return at;
      }).reverse();
      return place(`[${index.join(', ')}]`, type.elem, null, () => node.address + i * elementSize(type), false, node);
    });
  }

  function typeLabel(type) {
    if (type.k === 'array') return `ARRAY[${type.dims.map((d) => `${d.lo}..${d.hi}`).join(', ')}] OF ${typeLabel(type.elem)}`;
    return type.name;
  }

  function row(node, key, depth) {
    const folder = !scalar(node.type);
    const label = h(folder ? 'button' : 'span', { class: 'name', type: folder ? 'button' : null, 'aria-expanded': folder ? String(open.has(key)) : null }, node.name);
    const value = h(folder ? 'span' : 'button', { class: 'value', type: folder ? null : 'button', title: folder ? null : 'Change this value' });
    const force = folder ? h('span') : h('button', { class: 'force', type: 'button', title: 'Hold this value on every scan' }, 'Force');
    const element = h('div', { class: 'row', style: `--depth:${depth}` }, label, value, h('span', { class: 'type' }, typeLabel(node.type)), force);
    const entry = { node, key, element, value, force, folder };
    if (folder) {
      label.addEventListener('click', () => { if (!open.delete(key)) open.add(key); shape = ''; changed(); });
    } else {
      value.addEventListener('click', () => { if (!node.unknown) edit(entry); });
      force.addEventListener('click', () => {
        if (node.unknown) return;
        if (session.plc.forced(node) !== undefined) session.unforce(node);
        else session.force(node, readValue(session.plc.view, node.address, node.type, node.bit));
        changed();
      });
    }
    rows.push(entry);
    return element;
  }

  function edit(entry) {
    const { node } = entry;
    const now = readValue(session.plc.view, node.address, node.type, node.bit);
    const apply = (v) => { if (session.plc.forced(node) !== undefined) session.force(node, v); else session.write(node, v); };
    // A BOOL has only one other value, so a click is enough.
    if (node.type.name === 'BOOL') { apply(!now); changed(); return; }
    const input = h('input', { class: 'value-input', value: formatValue(now, node.type), 'aria-label': `New value for ${node.name}` });
    let done = false;
    const finish = (save) => {
      if (done) return;
      // Writing back an untouched REAL would round it to the digits shown.
      if (save && input.value !== shown) {
        try { apply(parseValue(input.value, node.type)); } catch (e) { input.setCustomValidity(e.message); input.reportValidity(); return; }
      }
      done = true;
      entry.editing = false;
      input.replaceWith(entry.value);
      changed();
    };
    const shown = input.value;
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); else input.setCustomValidity('');
    });
    input.addEventListener('blur', () => finish(false));
    entry.editing = true;
    entry.value.replaceWith(input);
    input.select();
  }

  function build() {
    rows = [];
    root.replaceChildren();
    for (const section of sections()) {
      root.append(h('h3', {}, section.title));
      const add = (node, key, depth) => {
        root.append(row(node, key, depth));
        if (!scalar(node.type) && open.has(key)) for (const child of children(node)) add(child, `${key}.${child.name}`, depth + 1);
      };
      for (const v of section.vars) add(v, `${section.title}.${v.name}`, 0);
    }
  }

  function update() {
    if (!session.plc) return;
    const frame = session.where?.stack.at(-1);
    const wanted = `${session.compiled.wasm.length}:${frame ? `${frame.pou}@${frame.self}` : ''}`;
    if (wanted !== shape && !rows.some((r) => r.editing)) { shape = wanted; build(); }
    for (const entry of rows) {
      if (entry.folder || entry.editing) continue;
      const { node } = entry;
      const unknown = node.unknown;
      text(entry.value, unknown ? 'not called yet' : formatValue(readValue(session.plc.view, node.address, node.type, node.bit), node.type));
      const forced = !unknown && session.plc.forced(node) !== undefined;
      attr(entry.element, 'data-forced', forced);
      text(entry.force, forced ? 'Release' : 'Force');
    }
  }

  return { update, reset() { shape = ''; open.clear(); rows = []; root.replaceChildren(); } };
}
