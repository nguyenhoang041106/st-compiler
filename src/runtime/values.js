// Reading and writing ST values in linear memory, guided by the type
// descriptions the compiler produced.

const SIZE = { BOOL: 1, SINT: 1, USINT: 1, BYTE: 1, INT: 2, UINT: 2, WORD: 2, DINT: 4, UDINT: 4, DWORD: 4, REAL: 4, LINT: 8, ULINT: 8, LWORD: 8, LREAL: 8, TIME: 8 };

export function sizeOf(type) {
  if (type.k === 'elem') return SIZE[type.name];
  if (type.k === 'enum') return 4;
  if (type.k === 'array') return type.stride * count(type);
  return Math.max(0, ...type.fields.map((f) => f.offset + (f.byRef ? 4 : sizeOf(f.type))));
}

export const count = (type) => type.dims.reduce((n, d) => n * (d.hi - d.lo + 1), 1);

export function readScalar(view, address, type, bit = null) {
  if (bit !== null) return !!(view.getUint8(address + (bit >> 3)) & (1 << (bit & 7)));
  if (type.k === 'enum') {
    const v = view.getInt32(address, true);
    return type.values.find((x) => x.value === v)?.name ?? v;
  }
  switch (type.name) {
    case 'BOOL': return view.getUint8(address) !== 0;
    case 'SINT': return view.getInt8(address);
    case 'USINT': case 'BYTE': return view.getUint8(address);
    case 'INT': return view.getInt16(address, true);
    case 'UINT': case 'WORD': return view.getUint16(address, true);
    case 'DINT': return view.getInt32(address, true);
    case 'UDINT': case 'DWORD': return view.getUint32(address, true);
    case 'LINT': return view.getBigInt64(address, true);
    case 'ULINT': case 'LWORD': return view.getBigUint64(address, true);
    case 'REAL': return view.getFloat32(address, true);
    case 'LREAL': return view.getFloat64(address, true);
    case 'TIME': return Number(view.getBigInt64(address, true));
    default: throw new Error(`unknown type ${type.name}`);
  }
}

export function writeScalar(view, address, type, value, bit = null) {
  if (bit !== null) {
    const byte = address + (bit >> 3), mask = 1 << (bit & 7);
    view.setUint8(byte, value ? view.getUint8(byte) | mask : view.getUint8(byte) & ~mask);
    return;
  }
  if (type.k === 'enum') {
    const v = typeof value === 'string' ? type.values.find((x) => x.name.toUpperCase() === value.toUpperCase())?.value : value;
    if (v === undefined) throw new Error(`'${value}' is not a value of ${type.name}`);
    view.setInt32(address, v, true);
    return;
  }
  switch (type.name) {
    case 'BOOL': view.setUint8(address, value ? 1 : 0); break;
    case 'SINT': view.setInt8(address, Number(value)); break;
    case 'USINT': case 'BYTE': view.setUint8(address, Number(value)); break;
    case 'INT': view.setInt16(address, Number(value), true); break;
    case 'UINT': case 'WORD': view.setUint16(address, Number(value), true); break;
    case 'DINT': view.setInt32(address, Number(value), true); break;
    case 'UDINT': case 'DWORD': view.setUint32(address, Number(value), true); break;
    case 'LINT': view.setBigInt64(address, BigInt(value), true); break;
    case 'ULINT': case 'LWORD': view.setBigUint64(address, BigInt(value), true); break;
    case 'REAL': view.setFloat32(address, Number(value), true); break;
    case 'LREAL': view.setFloat64(address, Number(value), true); break;
    case 'TIME': view.setBigInt64(address, BigInt(Math.round(Number(value))), true); break;
    default: throw new Error(`unknown type ${type.name}`);
  }
}

export function readValue(view, address, type, bit = null) {
  if (type.k === 'elem' || type.k === 'enum') return readScalar(view, address, type, bit);
  if (type.k === 'array') {
    const read = (dim, base, stride) => {
      const { lo, hi } = type.dims[dim];
      const len = hi - lo + 1;
      const own = stride / len;
      return Array.from({ length: len }, (_, i) => (dim === type.dims.length - 1
        ? readValue(view, base + i * own, type.elem)
        : read(dim + 1, base + i * own, own)));
    };
    return read(0, address, type.stride * count(type));
  }
  return Object.fromEntries(type.fields.filter((f) => !f.byRef).map((f) => [f.name, readValue(view, address + f.offset, f.type)]));
}
