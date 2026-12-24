// The data types and the rules for what converts to what.

const elem = (name, cat, bits, signed = false) => Object.freeze({ k: 'elem', name, cat, bits, signed, size: Math.max(1, bits / 8), align: Math.max(1, bits / 8) });

export const ELEMENTARY = Object.fromEntries([
  elem('BOOL', 'bool', 8),
  elem('SINT', 'int', 8, true), elem('INT', 'int', 16, true), elem('DINT', 'int', 32, true), elem('LINT', 'int', 64, true),
  elem('USINT', 'int', 8), elem('UINT', 'int', 16), elem('UDINT', 'int', 32), elem('ULINT', 'int', 64),
  elem('BYTE', 'bit', 8), elem('WORD', 'bit', 16), elem('DWORD', 'bit', 32), elem('LWORD', 'bit', 64),
  elem('REAL', 'real', 32, true), elem('LREAL', 'real', 64, true),
  elem('TIME', 'time', 64, true),
].map((t) => [t.name, t]));

export const T = ELEMENTARY;

// Literals have no type until they meet one.
export const ANY_INT_LIT = Object.freeze({ k: 'lit', cat: 'int', name: 'whole number' });
export const ANY_REAL_LIT = Object.freeze({ k: 'lit', cat: 'real', name: 'decimal number' });

export const TYPE_ALIASES = { INTEGER: 'INT', FLOAT: 'REAL', DOUBLE: 'LREAL', BOOLEAN: 'BOOL', LONG: 'DINT', SHORT: 'INT', CHAR: 'BYTE' };

const WIDENS = {
  SINT: ['INT', 'DINT', 'LINT', 'REAL', 'LREAL'],
  INT: ['DINT', 'LINT', 'REAL', 'LREAL'],
  DINT: ['LINT', 'LREAL'],
  USINT: ['UINT', 'UDINT', 'ULINT', 'INT', 'DINT', 'LINT', 'REAL', 'LREAL'],
  UINT: ['UDINT', 'ULINT', 'DINT', 'LINT', 'REAL', 'LREAL'],
  UDINT: ['ULINT', 'LINT', 'LREAL'],
  REAL: ['LREAL'],
  BYTE: ['WORD', 'DWORD', 'LWORD'],
  WORD: ['DWORD', 'LWORD'],
  DWORD: ['LWORD'],
};

// Starting value `over` laid on top of `base`. A structure keeps the fields not
// mentioned, at any depth; a list for an array, or a single value, replaces what
// was there.
export function overlay(base, over) {
  if (over === undefined) return base;
  if (!(base instanceof Map && over instanceof Map)) return over;
  const out = new Map(base);
  for (const [name, v] of over) out.set(name, overlay(out.get(name), v));
  return out;
}

export function typeName(t) {
  if (!t) return '?';
  if (t.k === 'array') return `ARRAY[${t.dims.map((d) => `${d.lo}..${d.hi}`).join(', ')}] OF ${typeName(t.elem)}`;
  return t.name ?? 'STRUCT';
}

export function sameType(a, b) {
  if (a === b) return true;
  if (a.k === 'array' && b.k === 'array') {
    return a.dims.length === b.dims.length && a.dims.every((d, i) => d.lo === b.dims[i].lo && d.hi === b.dims[i].hi) && sameType(a.elem, b.elem);
  }
  return false;
}

export function widens(from, to) {
  if (sameType(from, to)) return true;
  return from.k === 'elem' && to.k === 'elem' && (WIDENS[from.name]?.includes(to.name) ?? false);
}

export const isScalar = (t) => t.k === 'elem' || t.k === 'enum' || t.k === 'lit';
export const isInteger = (t) => (t.k === 'elem' || t.k === 'lit') && t.cat === 'int';
export const isNumeric = (t) => (t.k === 'elem' || t.k === 'lit') && (t.cat === 'int' || t.cat === 'real');

export function range(t) {
  const bits = BigInt(t.bits);
  if (t.cat === 'bool') return [0n, 1n];
  return t.signed ? [-(1n << (bits - 1n)), (1n << (bits - 1n)) - 1n] : [0n, (1n << bits) - 1n];
}

export const wrapInt = (t, v) => (t.signed ? BigInt.asIntN(t.bits, v) : BigInt.asUintN(t.bits, v));

export const alignUp = (n, a) => Math.ceil(n / a) * a;
