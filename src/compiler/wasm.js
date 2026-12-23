// A small WebAssembly assembler. A function body is a list of instructions such
// as ['i32.const', 5] or ['i32.load', 0, offset]; the same list is written out as
// binary for the engine and as text (WAT) for people.

const PLAIN = {
  unreachable: 0x00, nop: 0x01, else: 0x05, end: 0x0b, return: 0x0f, drop: 0x1a, select: 0x1b,
  'i32.eqz': 0x45, 'i32.eq': 0x46, 'i32.ne': 0x47, 'i32.lt_s': 0x48, 'i32.lt_u': 0x49, 'i32.gt_s': 0x4a, 'i32.gt_u': 0x4b, 'i32.le_s': 0x4c, 'i32.le_u': 0x4d, 'i32.ge_s': 0x4e, 'i32.ge_u': 0x4f,
  'i64.eqz': 0x50, 'i64.eq': 0x51, 'i64.ne': 0x52, 'i64.lt_s': 0x53, 'i64.lt_u': 0x54, 'i64.gt_s': 0x55, 'i64.gt_u': 0x56, 'i64.le_s': 0x57, 'i64.le_u': 0x58, 'i64.ge_s': 0x59, 'i64.ge_u': 0x5a,
  'f32.eq': 0x5b, 'f32.ne': 0x5c, 'f32.lt': 0x5d, 'f32.gt': 0x5e, 'f32.le': 0x5f, 'f32.ge': 0x60,
  'f64.eq': 0x61, 'f64.ne': 0x62, 'f64.lt': 0x63, 'f64.gt': 0x64, 'f64.le': 0x65, 'f64.ge': 0x66,
  'i32.add': 0x6a, 'i32.sub': 0x6b, 'i32.mul': 0x6c, 'i32.div_s': 0x6d, 'i32.div_u': 0x6e, 'i32.rem_s': 0x6f, 'i32.rem_u': 0x70, 'i32.and': 0x71, 'i32.or': 0x72, 'i32.xor': 0x73, 'i32.shl': 0x74, 'i32.shr_s': 0x75, 'i32.shr_u': 0x76, 'i32.rotl': 0x77, 'i32.rotr': 0x78,
  'i64.add': 0x7c, 'i64.sub': 0x7d, 'i64.mul': 0x7e, 'i64.div_s': 0x7f, 'i64.div_u': 0x80, 'i64.rem_s': 0x81, 'i64.rem_u': 0x82, 'i64.and': 0x83, 'i64.or': 0x84, 'i64.xor': 0x85, 'i64.shl': 0x86, 'i64.shr_s': 0x87, 'i64.shr_u': 0x88, 'i64.rotl': 0x89, 'i64.rotr': 0x8a,
  'f32.abs': 0x8b, 'f32.neg': 0x8c, 'f32.trunc': 0x8f, 'f32.nearest': 0x90, 'f32.sqrt': 0x91, 'f32.add': 0x92, 'f32.sub': 0x93, 'f32.mul': 0x94, 'f32.div': 0x95, 'f32.min': 0x96, 'f32.max': 0x97,
  'f64.abs': 0x99, 'f64.neg': 0x9a, 'f64.trunc': 0x9d, 'f64.nearest': 0x9e, 'f64.sqrt': 0x9f, 'f64.add': 0xa0, 'f64.sub': 0xa1, 'f64.mul': 0xa2, 'f64.div': 0xa3, 'f64.min': 0xa4, 'f64.max': 0xa5,
  'i32.wrap_i64': 0xa7, 'i64.extend_i32_s': 0xac, 'i64.extend_i32_u': 0xad,
  'f32.convert_i32_s': 0xb2, 'f32.convert_i32_u': 0xb3, 'f32.convert_i64_s': 0xb4, 'f32.convert_i64_u': 0xb5, 'f32.demote_f64': 0xb6,
  'f64.convert_i32_s': 0xb7, 'f64.convert_i32_u': 0xb8, 'f64.convert_i64_s': 0xb9, 'f64.convert_i64_u': 0xba, 'f64.promote_f32': 0xbb,
  'i32.extend8_s': 0xc0, 'i32.extend16_s': 0xc1,
};

// Saturating truncation: out-of-range values clamp and NaN gives 0.
const SATURATING = {
  'i32.trunc_sat_f32_s': 0, 'i32.trunc_sat_f32_u': 1, 'i32.trunc_sat_f64_s': 2, 'i32.trunc_sat_f64_u': 3,
  'i64.trunc_sat_f32_s': 4, 'i64.trunc_sat_f32_u': 5, 'i64.trunc_sat_f64_s': 6, 'i64.trunc_sat_f64_u': 7,
};

// [opcode, log2 of the natural alignment]
const MEMORY_OPS = {
  'i32.load': [0x28, 2], 'i64.load': [0x29, 3], 'f32.load': [0x2a, 2], 'f64.load': [0x2b, 3],
  'i32.load8_s': [0x2c, 0], 'i32.load8_u': [0x2d, 0], 'i32.load16_s': [0x2e, 1], 'i32.load16_u': [0x2f, 1],
  'i32.store': [0x36, 2], 'i64.store': [0x37, 3], 'f32.store': [0x38, 2], 'f64.store': [0x39, 3],
  'i32.store8': [0x3a, 0], 'i32.store16': [0x3b, 1],
};

const INDEXED = { br: 0x0c, br_if: 0x0d, call: 0x10, 'local.get': 0x20, 'local.set': 0x21, 'local.tee': 0x22, 'global.get': 0x23, 'global.set': 0x24 };
const BLOCKS = { block: 0x02, loop: 0x03, if: 0x04 };
export const VALUE_TYPES = { i32: 0x7f, i64: 0x7e, f32: 0x7d, f64: 0x7c };

export function uleb(n) {
  const out = [];
  let v = BigInt(n);
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v) byte |= 0x80;
    out.push(byte);
  } while (v);
  return out;
}

export function sleb(n) {
  const out = [];
  let v = BigInt(n);
  for (;;) {
    const byte = Number(v & 0x7fn);
    v >>= 7n;
    const done = (v === 0n && !(byte & 0x40)) || (v === -1n && byte & 0x40);
    out.push(done ? byte : byte | 0x80);
    if (done) return out;
  }
}

const float = (value, bytes) => {
  const view = new DataView(new ArrayBuffer(bytes));
  if (bytes === 4) view.setFloat32(0, value, true); else view.setFloat64(0, value, true);
  return [...new Uint8Array(view.buffer)];
};

const utf8 = (s) => {
  const bytes = [...new TextEncoder().encode(s)];
  return [...uleb(bytes.length), ...bytes];
};

function encodeInstruction([op, a, b], out) {
  if (op in PLAIN) out.push(PLAIN[op]);
  else if (op in MEMORY_OPS) { const [code, align] = MEMORY_OPS[op]; out.push(code, align, ...uleb(b ?? 0)); }
  else if (op in INDEXED) out.push(INDEXED[op], ...uleb(a));
  else if (op in BLOCKS) out.push(BLOCKS[op], a ? VALUE_TYPES[a] : 0x40);
  else if (op === 'i32.const') out.push(0x41, ...sleb(BigInt.asIntN(32, BigInt(a))));
  else if (op === 'i64.const') out.push(0x42, ...sleb(BigInt.asIntN(64, BigInt(a))));
  else if (op === 'f32.const') out.push(0x43, ...float(a, 4));
  else if (op === 'f64.const') out.push(0x44, ...float(a, 8));
  else if (op in SATURATING) out.push(0xfc, SATURATING[op]);
  else if (op === 'memory.copy') out.push(0xfc, 0x0a, 0x00, 0x00);
  else throw new Error(`unknown instruction ${op}`);
}

const section = (id, bytes) => [id, ...uleb(bytes.length), ...bytes];
const vector = (items) => [...uleb(items.length), ...items.flat()];

// module = { imports: [{module, name, params, results}], functions: [{name, params,
// results, locals, body}], globals: [{type, init}], pages, exports: [{name, kind, index}], data: {offset, bytes} }
export function encodeModule(module) {
  const types = [];
  const typeIndex = (params, results) => {
    const key = `${params.join()}>${results.join()}`;
    let i = types.findIndex((t) => t.key === key);
    if (i < 0) i = types.push({ key, bytes: [0x60, ...vector(params.map((p) => [VALUE_TYPES[p]])), ...vector(results.map((r) => [VALUE_TYPES[r]]))] }) - 1;
    return i;
  };
  const imports = module.imports.map((im) => [...utf8(im.module), ...utf8(im.name), 0x00, ...uleb(typeIndex(im.params, im.results))]);
  const funcs = module.functions.map((f) => uleb(typeIndex(f.params, f.results)));
  const code = module.functions.map((f) => {
    const body = [...vector(f.locals.map((t) => [1, VALUE_TYPES[t]]))];
    for (const ins of f.body) encodeInstruction(ins, body);
    body.push(0x0b);
    // Not spread: large bodies would overflow the argument limit.
    return uleb(body.length).concat(body);
  });
  const concat = (id, items) => {
    let body = uleb(items.length);
    for (const item of items) body = body.concat(item);
    return [id].concat(uleb(body.length), body);
  };
  const globals = module.globals.map((g) => [VALUE_TYPES[g.type], 0x01, 0x41, ...sleb(g.init), 0x0b]);
  const exports = module.exports.map((e) => [...utf8(e.name), e.kind === 'memory' ? 0x02 : 0x00, ...uleb(e.index)]);
  const out = [[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]];
  out.push(section(1, vector(types.map((t) => t.bytes))));
  out.push(concat(2, imports));
  out.push(concat(3, funcs));
  out.push(section(5, [0x01, 0x00, ...uleb(module.pages)]));
  out.push(concat(6, globals));
  out.push(concat(7, exports));
  out.push(concat(10, code));
  if (module.data.bytes.length) {
    const head = [0x00, 0x41, ...sleb(module.data.offset), 0x0b, ...uleb(module.data.bytes.length)];
    out.push(concat(11, [head.concat([...module.data.bytes])]));
  }
  let length = 0;
  for (const part of out) length += part.length;
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const part of out) { bytes.set(part, at); at += part.length; }
  return bytes;
}

// ---------------------------------------------------------------- text form

const watName = (s) => `$${s.replace(/[^0-9A-Za-z!#$%&'*+\-./:<=>?@\\^_`|~]/g, '_')}`;
const watFloat = (v) => (Number.isNaN(v) ? 'nan' : v === Infinity ? 'inf' : v === -Infinity ? '-inf' : Object.is(v, -0) ? '-0' : String(v));

export function printModule(module) {
  const names = [...module.imports.map((i) => `${i.module}.${i.name}`), ...module.functions.map((f) => f.name)].map(watName);
  const sig = (params, results) => `${params.map((p) => ` (param ${p})`).join('')}${results.map((r) => ` (result ${r})`).join('')}`;
  const out = ['(module'];
  module.imports.forEach((im, i) => out.push(`  (import "${im.module}" "${im.name}" (func ${names[i]}${sig(im.params, im.results)}))`));
  out.push(`  (memory (export "memory") ${module.pages})`);
  for (const g of module.globals) out.push(`  (global (mut ${g.type}) (${g.type}.const ${g.init}))`);
  module.functions.forEach((f, i) => {
    const index = module.imports.length + i;
    const exported = module.exports.find((e) => e.kind === 'func' && e.index === index);
    out.push(`  (func ${names[index]}${exported ? ` (export "${exported.name}")` : ''}${sig(f.params, f.results)}`);
    if (f.locals.length) out.push(`    (local ${f.locals.join(' ')})`);
    let depth = 2;
    for (const [op, a, b] of f.body) {
      if (op === 'end' || op === 'else') depth--;
      let text = op;
      if (op in MEMORY_OPS) text += b ? ` offset=${b}` : '';
      else if (op === 'call') text += ` ${names[a]}`;
      else if (op in INDEXED) text += ` ${a}`;
      else if (op in BLOCKS) text += a ? ` (result ${a})` : '';
      else if (op === 'i32.const') text += ` ${BigInt.asIntN(32, BigInt(a))}`;
      else if (op === 'i64.const') text += ` ${BigInt.asIntN(64, BigInt(a))}`;
      else if (op === 'f32.const' || op === 'f64.const') text += ` ${watFloat(a)}`;
      out.push(`${'  '.repeat(depth)}${text}`);
      if (op in BLOCKS || op === 'else') depth++;
    }
    out.push('  )');
  });
  if (module.data.bytes.length) {
    const escaped = [...module.data.bytes].map((b) => `\\${b.toString(16).padStart(2, '0')}`).join('');
    out.push(`  (data (i32.const ${module.data.offset}) "${escaped}")`);
  }
  out.push(')');
  return out.join('\n');
}
