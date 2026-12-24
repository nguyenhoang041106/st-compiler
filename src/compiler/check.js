// Semantic analysis. Takes the parse tree, reports mistakes, gives every
// variable an address, and builds a typed tree that the code generator can turn
// into WebAssembly without making any further decisions about meaning.

import { T, ANY_INT_LIT, ANY_REAL_LIT, TYPE_ALIASES, typeName, sameType, widens, isInteger, isNumeric, range, wrapInt, alignUp, overlay } from './types.js';
import { BUILTINS, REAL_FUNCTIONS } from './builtins.js';
import { closest } from './diagnostics.js';
import { MEMORY } from './memory.js';

const ERR = Object.freeze({ k: 'error', name: '?' });
const bad = () => ({ op: 'const', type: ERR, value: 0n });
const isBad = (ir) => ir.type === ERR;
const up = (s) => s.toUpperCase();

const OP_NAMES = { '+': 'add', '-': 'sub', '*': 'mul', '/': 'div', MOD: 'mod', '**': 'pow', AND: 'and', OR: 'or', XOR: 'xor', AND_THEN: 'andthen', OR_ELSE: 'orelse', '=': 'eq', '<>': 'ne', '<': 'lt', '>': 'gt', '<=': 'le', '>=': 'ge' };
const COMPARISONS = new Set(['eq', 'ne', 'lt', 'gt', 'le', 'ge']);
const LOGIC = new Set(['and', 'or', 'xor', 'andthen', 'orelse']);

export function check(units, libUnits, diags, sourceLength) {
  const types = new Map();     // user-defined data types
  const pous = new Map();      // functions, function blocks, programs
  const globals = new Map();
  const enumValues = new Map();
  const statements = [];
  const images = [];           // initial values to write into memory
  const calls = [];            // [from POU, to POU, node] for the recursion check
  let top = MEMORY.DATA;

  const alloc = (size, align) => {
    top = alignUp(top, align);
    const at = top;
    top += size;
    return at;
  };

  const position = (node) => diags.position(node.start);

  // ---------------------------------------------------------------- names

  const userNames = new Set(units.filter((u) => u.id || u.kind === 'type').map((u) => up(u.id?.name ?? u.name)));
  const allUnits = [...libUnits.filter((u) => !userNames.has(up(u.id.name))).map((u) => ({ ...u, lib: true })), ...units];
  const globalBlocks = [];

  for (const u of allUnits) {
    if (u.kind === 'globals') { globalBlocks.push(u.block); continue; }
    const nameNode = u.kind === 'type' ? u : u.id;
    const key = up(nameNode.name);
    if (types.has(key) || pous.has(key)) { diags.error('E-DUPLICATE', `'${nameNode.name}' is declared twice`, nameNode); continue; }
    if (T[key]) { diags.error('E-RESERVED', `'${nameNode.name}' is a built-in type and cannot be redeclared`, nameNode); continue; }
    if (u.kind === 'type') types.set(key, { decl: u, type: null, resolving: false });
    else pous.set(key, { unit: u, kind: u.kind, name: u.id.name, lib: !!u.lib, fbType: null, resolving: false, info: null });
  }

  // ---------------------------------------------------------------- types

  function resolveType(spec, context) {
    switch (spec.kind) {
      case 'named': return resolveNamed(spec);
      case 'array': {
        const dims = spec.dims.map((d) => {
          const lo = constantInt(d.lo), hi = constantInt(d.hi);
          if (lo === null || hi === null) return { lo: 0, hi: 0 };
          if (hi < lo) diags.error('E-BOUNDS', `the upper bound ${hi} is below the lower bound ${lo}`, d.hi);
          return { lo: Number(lo), hi: Number(hi > lo ? hi : lo) };
        });
        const element = resolveType(spec.elem, context);
        if (element === ERR) return ERR;
        const count = dims.reduce((n, d) => n * (d.hi - d.lo + 1), 1);
        const stride = alignUp(element.size, element.align);
        if (count * stride > MEMORY.MAX_BYTES / 2) { diags.error('E-BOUNDS', 'this array is too large', spec); return ERR; }
        return { k: 'array', dims, elem: element, elemInit: startOf(spec.elem), count, stride, size: count * stride, align: element.align };
      }
      case 'struct': {
        const fields = [];
        const seen = new Set();
        let size = 0, align = 1;
        for (const d of spec.fields) {
          const ft = resolveType(d.type, context);
          if (ft === ERR) continue;
          if (ft.k === 'fb') { diags.error('E-TYPE', 'a structure cannot contain a function block', d.type); continue; }
          for (const n of d.names) {
            if (seen.has(up(n.name))) { diags.error('E-DUPLICATE', `the field '${n.name}' is declared twice`, n); continue; }
            seen.add(up(n.name));
            size = alignUp(size, ft.align);
            fields.push({ name: n.name, upper: up(n.name), type: ft, offset: size, init: overlay(startOf(d.type), d.init ? evalInit(d.init, ft) : undefined) });
            size += ft.size;
            align = Math.max(align, ft.align);
          }
        }
        return { k: 'struct', name: context, fields, size: alignUp(Math.max(size, 1), align), align };
      }
      case 'enum': {
        const type = { k: 'enum', name: context ?? 'enumeration', values: [], size: 4, align: 4, default: 0n };
        let value = 0n;
        for (const v of spec.values) {
          if (v.value) value = constantInt(v.value) ?? value;
          const key = up(v.name);
          if (type.values.some((x) => x.upper === key)) diags.error('E-DUPLICATE', `the value '${v.name}' appears twice`, v);
          else {
            type.values.push({ name: v.name, upper: key, value });
            if (!enumValues.has(key)) enumValues.set(key, []);
            enumValues.get(key).push({ type, value });
          }
          value += 1n;
        }
        type.default = type.values[0]?.value ?? 0n;
        return type;
      }
      default: return ERR;
    }
  }

  // What a variable of this type starts as before anything is said on the
  // variable itself. The type keeps one identity whatever it starts with.
  function startOf(spec) {
    if (spec.kind !== 'named') return undefined;
    const t = types.get(up(spec.name));
    return t?.type && t.type !== ERR ? overlay(startOf(t.decl.spec), t.start) : undefined;
  }

  function resolveNamed(spec) {
    const key = up(spec.name);
    if (T[key]) return T[key];
    const t = types.get(key);
    if (t) {
      if (t.type) return t.type;
      if (t.resolving) { diags.error('E-RECURSION', `the type '${spec.name}' contains itself`, spec); return ERR; }
      t.resolving = true;
      // A TYPE sees only global constants, wherever it happens to be used first.
      const type = withConstants(new Map(), () => {
        const resolved = resolveType(t.decl.spec, t.decl.name);
        if (t.decl.init && resolved !== ERR) t.start = evalInit(t.decl.init, resolved);
        return resolved;
      });
      t.resolving = false;
      t.type = type;
      return type;
    }
    const p = pous.get(key);
    if (p?.kind === 'function_block') return fbType(p, spec);
    if (TYPE_ALIASES[key]) diags.error('E-UNKNOWN-TYPE', `unknown type '${spec.name}'`, spec, `the IEC name is ${TYPE_ALIASES[key]}`);
    else {
      const guess = closest(spec.name, [...Object.keys(T), ...types.keys(), ...pous.keys()]);
      diags.error('E-UNKNOWN-TYPE', `unknown type '${spec.name}'`, spec, guess ? `did you mean '${guess}'?` : undefined);
    }
    return ERR;
  }

  function fbType(p, node) {
    if (p.fbType) return p.fbType;
    if (p.resolving) { diags.error('E-RECURSION', `the function block '${p.name}' contains itself`, node); return ERR; }
    p.resolving = true;
    const type = { k: 'fb', name: p.name, lib: p.lib, fields: [], byName: new Map(), temps: [], size: 0, align: 1, pou: p };
    let size = 0;
    const place = (bytes, align) => {
      size = alignUp(size, align);
      const at = size;
      size += bytes;
      type.align = Math.max(type.align, align);
      return at;
    };
    // VAR_TEMP goes last so it can be reset as one block.
    const blocks = [...p.unit.blocks].sort((a, b) => (a.kind === 'VAR_TEMP') - (b.kind === 'VAR_TEMP'));
    let tempStart = null;
    const locals = new Map();
    withConstants(locals, () => { for (const block of blocks) {
      if (block.kind === 'VAR_EXTERNAL') { checkExternal(block); continue; }
      if (block.kind === 'VAR_GLOBAL') { diags.error('E-SCOPE', 'VAR_GLOBAL belongs outside every block', block); continue; }
      if (block.kind === 'VAR_TEMP' && tempStart === null) { size = alignUp(size, 8); tempStart = size; }
      for (const sym of declare(block, p, 'self', place)) {
        if (type.byName.has(sym.upper)) { diags.error('E-DUPLICATE', `'${sym.name}' is declared twice`, sym.node); continue; }
        type.byName.set(sym.upper, sym);
        type.fields.push(sym);
      }
    } });
    type.size = alignUp(Math.max(size, 1), Math.max(type.align, tempStart === null ? 1 : 8));
    if (tempStart !== null) type.temps = { offset: tempStart, size: type.size - tempStart };
    else type.temps = null;
    p.resolving = false;
    p.fbType = type;
    return type;
  }

  // ---------------------------------------------------------------- variables

  const SECTIONS = { VAR: 'local', VAR_INPUT: 'input', VAR_OUTPUT: 'output', VAR_IN_OUT: 'inout', VAR_TEMP: 'temp', VAR_GLOBAL: 'global' };

  // Turns one VAR block into symbols; `place` hands out storage.
  function declare(block, owner, root, place) {
    const out = [];
    const section = SECTIONS[block.kind];
    if (block.constant && (section === 'input' || section === 'output' || section === 'inout')) {
      diags.error('E-SCOPE', `${block.kind} cannot be CONSTANT`, block, 'declare constants in VAR CONSTANT');
    }
    for (const d of block.decls) {
      const type = resolveType(d.type, undefined);
      if (type === ERR) {
        for (const n of d.names) out.push({ name: n.name, upper: up(n.name), type: ERR, section, root, offset: 0, node: n, used: true });
        continue;
      }
      if (type.k === 'fb' && owner?.kind === 'function') diags.error('E-FB-IN-FUNCTION', 'a FUNCTION cannot hold a function block, because it keeps no memory between calls', d.type, 'make this a FUNCTION_BLOCK instead');
      if (type.k === 'fb' && section !== 'local' && section !== 'global') diags.error('E-TYPE', `a function block instance cannot be declared in ${block.kind}`, d.type);
      let init;
      if (d.init) {
        if (section === 'inout') diags.error('E-INOUT', 'VAR_IN_OUT cannot have a starting value', d.init);
        else init = evalInit(d.init, type);
      }
      if (section !== 'inout') init = overlay(startOf(d.type), init);
      for (const n of d.names) {
        const sym = { name: n.name, upper: up(n.name), type, section, root, offset: 0, node: n, init, used: false, constant: block.constant, byRef: section === 'inout' };
        if (enumValues.has(sym.upper) && enumValues.get(sym.upper).length) { /* a variable may shadow an enum value */ }
        if (n.at) locate(sym, n.at, owner);
        else if (block.constant) {
          if (!d.init) diags.error('E-CONSTANT-EXPR', `the constant '${n.name}' needs a value`, n);
          if (type.k === 'elem' || type.k === 'enum') sym.value = init ?? (type.k === 'enum' ? type.default : type.cat === 'real' ? 0 : 0n);
          else {
            sym.root = 'abs';
            sym.offset = alloc(type.size, type.align);
            images.push({ address: sym.offset, type, init });
          }
        } else if (sym.byRef) sym.offset = place(4, 4);
        else sym.offset = place(type.size, type.align);
        if (owner) constantScope.symbols.set(sym.upper, sym);
        out.push(sym);
      }
    }
    return out;
  }

  function locate(sym, at, owner) {
    const { area, size, index, bit } = at.value;
    const sizes = { X: 1, B: 1, W: 2, D: 4, L: 8 };
    const t = sym.type;
    const fits = size === 'X' ? t.name === 'BOOL' : t.k === 'elem' && t.name !== 'BOOL' && t.size === sizes[size];
    if (owner && owner.kind !== 'program') diags.error('E-ADDRESS', 'AT addresses are allowed in a PROGRAM or VAR_GLOBAL only', at);
    if (!fits) diags.error('E-ADDRESS', `${at.text} holds ${size === 'X' ? 'a BOOL' : `a ${sizes[size] * 8}-bit value`}, not ${typeName(t)}`, at);
    if (size === 'X' && (bit === null || bit > 7)) diags.error('E-ADDRESS', 'a bit address needs a byte and a bit from 0 to 7, such as %IX0.3', at);
    if (size !== 'X' && bit !== null) diags.error('E-ADDRESS', `${at.text} takes no bit number`, at);
    const byte = index * sizes[size];
    if (byte + sizes[size] > MEMORY[`${area}_SIZE`]) diags.error('E-ADDRESS', `${at.text} is beyond the ${area} area (${MEMORY[`${area}_SIZE`]} bytes)`, at);
    sym.root = 'abs';
    sym.offset = MEMORY[area] + byte;
    sym.bit = size === 'X' ? (bit ?? 0) & 7 : null;
    sym.located = at.text.toUpperCase();
    sym.area = area;
  }

  function checkExternal(block) {
    for (const d of block.decls) {
      const type = resolveType(d.type);
      for (const n of d.names) {
        const g = globals.get(up(n.name));
        if (!g) diags.error('E-UNDECLARED', `there is no global variable '${n.name}'`, n);
        else if (type !== ERR && g.type !== ERR && !sameType(type, g.type)) diags.error('E-TYPE', `'${n.name}' is ${typeName(g.type)} in VAR_GLOBAL, not ${typeName(type)}`, n);
      }
    }
  }

  // ---------------------------------------------------------------- constants

  function constantInt(node) {
    const ir = expr(node, null, constantScope);
    if (isBad(ir)) return null;
    if (ir.op !== 'const' || !(ir.type.cat === 'int' || ir.type.k === 'enum')) {
      diags.error('E-CONSTANT-EXPR', 'a constant whole number is needed here', node);
      return null;
    }
    return ir.value;
  }

  // Starting values: scalar, array of values, or a map of field values.
  function evalInit(node, type) {
    if (node.kind === 'arrayInit') {
      if (type.k !== 'array') { diags.error('E-TYPE', `[...] starts an array, but this is ${typeName(type)}`, node); return undefined; }
      const values = [];
      for (const item of node.items) {
        const repeat = item.repeat ? Number(constantInt(item.repeat) ?? 0n) : 1;
        const v = item.value ? evalInit(item.value, type.elem) : undefined;
        for (let i = 0; i < repeat && values.length <= type.count; i++) values.push(v);
      }
      if (values.length > type.count) diags.error('E-BOUNDS', `too many starting values: the array holds ${type.count}`, node);
      return values;
    }
    if (node.kind === 'structInit') {
      if (type.k !== 'struct' && type.k !== 'fb') { diags.error('E-TYPE', `(field := value) starts a structure, but this is ${typeName(type)}`, node); return undefined; }
      const map = new Map();
      for (const f of node.fields) {
        const field = type.fields.find((x) => x.upper === up(f.name));
        if (!field) diags.error('E-MEMBER', `${typeName(type)} has no field '${f.name}'`, f);
        else map.set(field.upper, evalInit(f.value, field.type));
      }
      return map;
    }
    if (type.k !== 'elem' && type.k !== 'enum') { diags.error('E-TYPE', `a ${typeName(type)} cannot start from a single value`, node); return undefined; }
    const ir = coerce(expr(node, type, constantScope), type, node);
    if (isBad(ir)) return undefined;
    if (ir.op !== 'const') { diags.error('E-CONSTANT-EXPR', 'a starting value must be a constant', node); return undefined; }
    return ir.value;
  }

  // ---------------------------------------------------------------- expressions

  // Array bounds and starting values are worked out at compile time. `symbols`
  // holds the variables of the block being declared, so its constants count.
  const constantScope = { symbols: new Map(), pou: null, constantsOnly: true };

  function withConstants(locals, work) {
    const outer = constantScope.symbols;
    constantScope.symbols = locals;
    try { return work(); } finally { constantScope.symbols = outer; }
  }

  function lookup(name, scope) {
    return scope.symbols.get(up(name)) ?? (scope.pou?.lib ? null : globals.get(up(name)) ?? null);
  }

  // Only a function block instance (or an array of them) can be called, so any
  // other variable leaves a standard function of the same name usable.
  const mayBeCalled = (sym) => sym?.type.k === 'fb' || sym?.type.k === 'array';

  function allNames(scope) {
    return [...scope.symbols.values(), ...globals.values()].map((s) => s.name);
  }

  function literal(node, hint) {
    if (node.typeName) {
      const t = T[node.typeName];
      if (!t) {
        const e = resolveNamed({ name: node.typeName, start: node.start, end: node.end });
        if (e !== ERR) diags.error('E-TYPE', `${node.typeName}# needs an elementary type`, node);
        return bad();
      }
      const raw = { op: 'const', type: node.lit === 'real' ? ANY_REAL_LIT : ANY_INT_LIT, value: node.value };
      if (t.cat === 'bool') {
        if (node.value === 0n || node.value === 1n) return { op: 'const', type: T.BOOL, value: node.value };
        diags.error('E-RANGE', 'BOOL# takes 0, 1, TRUE or FALSE', node);
        return bad();
      }
      return coerce(raw, t, node);
    }
    if (node.lit === 'bool') return { op: 'const', type: T.BOOL, value: node.value ? 1n : 0n };
    if (node.lit === 'time') return { op: 'const', type: T.TIME, value: node.value };
    if (node.lit === 'real') {
      if (!Number.isFinite(node.value)) { diags.error('E-RANGE', 'this number is too large to be held', node); return bad(); }
      return { op: 'const', type: ANY_REAL_LIT, value: node.value };
    }
    return { op: 'const', type: ANY_INT_LIT, value: node.value };
  }

  function coerce(ir, target, node, what) {
    if (isBad(ir) || target === ERR) return bad();
    const from = ir.type;
    if (from.k === 'lit') {
      if (target.k === 'elem') {
        if (target.cat === 'int' || target.cat === 'bit') {
          if (from.cat === 'int') {
            const [lo, hi] = range(target);
            if (ir.value < lo || ir.value > hi) { diags.error('E-RANGE', `${ir.value} does not fit in ${target.name} (${lo}..${hi})`, node); return bad(); }
            return { op: 'const', type: target, value: ir.value };
          }
        } else if (target.cat === 'real') {
          const v = target.bits === 32 ? Math.fround(Number(ir.value)) : Number(ir.value);
          if (!Number.isFinite(v)) { diags.error('E-RANGE', `${ir.value} does not fit in ${target.name}`, node, 'LREAL holds larger numbers'); return bad(); }
          return { op: 'const', type: target, value: v };
        }
      }
      const hint = target.k === 'elem' && target.cat === 'bool' ? 'write TRUE or FALSE'
        : target.k === 'elem' && target.cat === 'time' ? 'write a time such as T#2s'
        : target.k === 'elem' && from.cat === 'real' ? 'REAL_TO_INT(...) rounds, TRUNC(...) cuts off the fraction'
        : undefined;
      diags.error('E-TYPE', `a ${from.name} cannot be used where ${typeName(target)} is expected`, node, hint);
      return bad();
    }
    if (sameType(from, target)) return ir;
    if (widens(from, target)) {
      if (ir.op === 'const') return { op: 'const', type: target, value: target.cat === 'real' ? Number(ir.value) : ir.value };
      return { op: 'convert', type: target, from, arg: ir };
    }
    let hint;
    if (from.k === 'elem' && target.k === 'elem') hint = `convert it with ${from.name}_TO_${target.name}(...)`;
    diags.error('E-TYPE', what ? `cannot ${what}: ${typeName(from)} is not ${typeName(target)}` : `${typeName(from)} cannot be used where ${typeName(target)} is expected`, node, hint);
    return bad();
  }

  // Gives a literal that never met a type the natural one.
  function concrete(ir, node) {
    if (ir.type.k !== 'lit') return ir;
    if (ir.type.cat === 'real') return coerce(ir, T.REAL, node);
    const [lo, hi] = range(T.DINT);
    return coerce(ir, ir.value >= lo && ir.value <= hi ? T.DINT : T.LINT, node);
  }

  function value(node, target, scope, what) {
    return coerce(expr(node, target, scope), target, node, what);
  }

  function expr(node, hint, scope) {
    switch (node.kind) {
      case 'lit': return literal(node, hint);
      case 'qualified': {
        const t = types.has(up(node.typeName)) ? resolveNamed({ name: node.typeName, start: node.start, end: node.end }) : null;
        if (t?.k === 'enum') return enumValue(t, node.member, node);
        if (up(node.typeName) === 'BOOL' && ['TRUE', 'FALSE'].includes(up(node.member))) return { op: 'const', type: T.BOOL, value: up(node.member) === 'TRUE' ? 1n : 0n };
        diags.error('E-UNKNOWN-TYPE', `unknown enumeration '${node.typeName}'`, node);
        return bad();
      }
      case 'name': return nameExpr(node, hint, scope);
      case 'direct': case 'bit': case 'index': case 'member': {
        if (node.kind === 'member' && node.obj.kind === 'name' && !lookup(node.obj.name, scope) && types.has(up(node.obj.name))) {
          const t = resolveNamed({ name: node.obj.name, start: node.obj.start, end: node.obj.end });
          if (t.k === 'enum') return enumValue(t, node.field, node);
        }
        const place = lvalue(node, scope);
        return place ? load(place) : bad();
      }
      case 'unary': return unary(node, hint, scope);
      case 'binary': return binary(node, hint, scope);
      case 'call': return callExpr(node, hint, scope);
      default:
        diags.error('E-TYPE', 'this cannot be used as a value', node);
        return bad();
    }
  }

  function enumValue(type, member, node) {
    const v = type.values.find((x) => x.upper === up(member));
    if (v) return { op: 'const', type, value: v.value };
    const guess = closest(member, type.values.map((x) => x.name));
    diags.error('E-MEMBER', `${type.name} has no value '${member}'`, node, guess ? `did you mean '${guess}'?` : undefined);
    return bad();
  }

  function nameExpr(node, hint, scope) {
    const sym = lookup(node.name, scope);
    if (sym) {
      sym.used = true;
      if (sym.type === ERR) return bad();
      if (sym.constant && sym.value !== undefined) return { op: 'const', type: sym.type, value: sym.value };
      if (scope.constantsOnly) { diags.error('E-CONSTANT-EXPR', `'${node.name}' is not a constant`, node); return bad(); }
      return load(placeOf(sym));
    }
    const values = enumValues.get(up(node.name));
    if (values) {
      const wanted = values.find((v) => hint && v.type === hint) ?? (values.length === 1 ? values[0] : null);
      if (wanted) return { op: 'const', type: wanted.type, value: wanted.value };
      diags.error('E-AMBIGUOUS', `'${node.name}' belongs to more than one enumeration`, node, `write ${values[0].type.name}#${node.name}`);
      return bad();
    }
    const pou = pous.get(up(node.name));
    if (pou?.kind === 'function') diags.error('E-UNDECLARED', `'${node.name}' is a function; call it with brackets`, node);
    else undeclared(node, scope);
    return bad();
  }

  function undeclared(node, scope) {
    const guess = closest(node.name, allNames(scope));
    diags.error('E-UNDECLARED', `'${node.name}' is not declared`, node, guess ? `did you mean '${guess}'?` : 'declare it in a VAR block');
  }

  const load = (place) => (place.type === ERR ? bad()
    : place.constant !== undefined ? { op: 'const', type: place.type, value: place.constant }
    : { op: 'load', type: place.type, place });

  function placeOf(sym) {
    const base = sym.byRef ? { kind: 'ref', root: sym.root, at: sym.offset } : { kind: sym.root };
    return {
      base, offset: sym.byRef ? 0 : sym.offset, type: sym.type, indices: [], bit: sym.bit ?? null,
      readonly: sym.constant ? 'constant' : sym.area === 'I' ? 'input' : null, name: sym.name, sym,
    };
  }

  // A place is something that can be read and, unless read-only, written.
  function lvalue(node, scope) {
    switch (node.kind) {
      case 'name': {
        const sym = lookup(node.name, scope);
        if (!sym) { undeclared(node, scope); return null; }
        sym.used = true;
        if (sym.type === ERR) return null;
        if (sym.constant && sym.value !== undefined) {
          return { base: { kind: 'none' }, offset: 0, type: sym.type, indices: [], bit: null, readonly: 'constant', name: sym.name, sym };
        }
        return placeOf(sym);
      }
      case 'direct': {
        const { area, size, index, bit } = node.address;
        const type = { X: T.BOOL, B: T.BYTE, W: T.WORD, D: T.DWORD, L: T.LWORD }[size];
        const sym = { type };
        locate(sym, { value: node.address, text: node.text, start: node.start, end: node.end }, null);
        return { base: { kind: 'abs' }, offset: sym.offset, type, indices: [], bit: sym.bit, readonly: area === 'I' ? 'input' : null, name: node.text };
      }
      case 'member': {
        const obj = lvalue(node.obj, scope);
        if (!obj) return null;
        const t = obj.type;
        const field = { start: node.fieldStart, end: node.end };
        if (t.k === 'struct') {
          const f = t.fields.find((x) => x.upper === up(node.field));
          if (!f) return noMember(t, node.field, t.fields, field);
          return { ...obj, offset: obj.offset + f.offset, type: f.type, name: `${obj.name}.${f.name}`, sym: undefined };
        }
        if (t.k === 'fb') {
          const f = t.byName.get(up(node.field));
          const visible = t.fields.filter((x) => x.section === 'input' || x.section === 'output');
          if (!f) return noMember(t, node.field, visible, field);
          if (f.section !== 'input' && f.section !== 'output') {
            diags.error('E-MEMBER', `'${f.name}' is internal to ${t.name}`, field, `only its inputs and outputs can be used: ${visible.map((x) => x.name).join(', ')}`);
            return null;
          }
          return {
            ...obj, offset: obj.offset + f.offset, type: f.type, name: `${obj.name}.${f.name}`, bit: f.bit ?? null,
            readonly: f.section === 'output' ? 'output' : obj.readonly, sym: undefined,
          };
        }
        diags.error('E-MEMBER', `${typeName(t)} has no members`, field);
        return null;
      }
      case 'bit': {
        const obj = lvalue(node.obj, scope);
        if (!obj) return null;
        const t = obj.type;
        if (t.k !== 'elem' || (t.cat !== 'int' && t.cat !== 'bit') || obj.bit !== null) { diags.error('E-TYPE', `only whole numbers and bit strings have bits, not ${typeName(t)}`, node); return null; }
        if (node.bit >= t.bits) { diags.error('E-BOUNDS', `${t.name} has bits 0..${t.bits - 1}`, node); return null; }
        // A scalar constant has no address, so its bit is known here and now.
        if (obj.base.kind === 'none') return { ...obj, type: T.BOOL, constant: (obj.sym.value >> BigInt(node.bit)) & 1n, name: `${obj.name}.${node.bit}`, sym: undefined };
        return { ...obj, type: T.BOOL, bit: node.bit, bitOf: t, name: `${obj.name}.${node.bit}`, sym: undefined };
      }
      case 'index': {
        const obj = lvalue(node.obj, scope);
        if (!obj) return null;
        const t = obj.type;
        if (t.k !== 'array') { diags.error('E-TYPE', `${typeName(t)} is not an array, so it cannot be indexed`, node); return null; }
        if (node.indices.length !== t.dims.length) { diags.error('E-BOUNDS', `this array needs ${t.dims.length} index${t.dims.length > 1 ? 'es' : ''}, not ${node.indices.length}`, node); return null; }
        let offset = obj.offset;
        const indices = [...obj.indices];
        let stride = t.stride * t.count;
        for (let i = 0; i < t.dims.length; i++) {
          const { lo, hi } = t.dims[i];
          const len = hi - lo + 1;
          stride /= len;
          const n = node.indices[i];
          let ir = concrete(expr(n, T.DINT, scope), n);
          if (isBad(ir)) return null;
          if (!(ir.type.k === 'elem' && ir.type.cat === 'int')) { diags.error('E-TYPE', `an index must be a whole number, not ${typeName(ir.type)}`, n); return null; }
          if (ir.op === 'const') {
            if (ir.value < BigInt(lo) || ir.value > BigInt(hi)) { diags.error('E-BOUNDS', `index ${ir.value} is outside ${lo}..${hi}`, n); return null; }
            offset += (Number(ir.value) - lo) * stride;
          } else indices.push({ expr: ir, lo, len, stride });
        }
        return { ...obj, offset, indices, type: t.elem, name: `${obj.name}[...]`, sym: undefined };
      }
      case 'call':
        diags.error('E-TYPE', 'the result of a call cannot be assigned to or indexed', node);
        return null;
      default:
        diags.error('E-TYPE', 'this is not a variable', node);
        return null;
    }
  }

  function noMember(t, name, fields, node) {
    const guess = closest(name, fields.map((f) => f.name));
    diags.error('E-MEMBER', `${typeName(t)} has no member '${name}'`, node, guess ? `did you mean '${guess}'?` : `it has: ${fields.map((f) => f.name).join(', ')}`);
    return null;
  }

  function writable(place, node) {
    if (!place) return false;
    if (!place.readonly) return true;
    const why = place.readonly === 'constant' ? `'${place.name}' is CONSTANT and cannot be changed`
      : place.readonly === 'input' ? `'${place.name}' is a physical input; the program can only read it`
      : `'${place.name}' is an output of the block and is set by the block itself`;
    diags.error('E-CONST', why, node);
    return false;
  }

  function unary(node, hint, scope) {
    let arg = expr(node.arg, hint, scope);
    if (isBad(arg)) return arg;
    const t = arg.type;
    if (node.op === 'NOT') {
      if (t.k === 'lit' && hint?.cat === 'bit') arg = coerce(arg, hint, node.arg);
      const a = arg.type;
      if (!(a.k === 'elem' && (a.cat === 'bool' || a.cat === 'bit'))) { diags.error('E-TYPE', `NOT works on BOOL and bit strings, not ${typeName(a)}`, node); return bad(); }
      if (arg.op === 'const') return { op: 'const', type: a, value: a.cat === 'bool' ? (arg.value ? 0n : 1n) : BigInt.asUintN(a.bits, ~arg.value) };
      return { op: 'unary', type: a, operator: 'not', arg };
    }
    if (t.k === 'lit') return { op: 'const', type: t, value: -arg.value };
    if (!(t.k === 'elem' && ((t.cat === 'int' && t.signed) || t.cat === 'real'))) {
      diags.error('E-TYPE', `'-' cannot negate ${typeName(t)}`, node, t.cat === 'int' ? 'unsigned types have no negative values' : undefined);
      return bad();
    }
    if (arg.op === 'const') return { op: 'const', type: t, value: t.cat === 'real' ? -arg.value : wrapInt(t, -arg.value) };
    return { op: 'unary', type: t, operator: 'neg', arg };
  }

  function binary(node, hint, scope) {
    const operator = OP_NAMES[node.op];
    const comparison = COMPARISONS.has(operator);
    const inner = comparison ? null : hint;
    let l = expr(node.l, inner, scope);
    let r = expr(node.r, l.type.k === 'enum' ? l.type : inner, scope);
    if (l.type.k === 'lit' && r.type.k === 'enum') l = expr(node.l, r.type, scope);
    if (isBad(l) || isBad(r)) return bad();
    const a = l.type, b = r.type;
    const mismatch = (extra) => {
      diags.error('E-TYPE', `'${node.op}' cannot combine ${typeName(a)} and ${typeName(b)}`, node, extra);
      return bad();
    };

    // TIME has its own arithmetic.
    if (!comparison && (a === T.TIME || b === T.TIME)) return timeArithmetic(node, operator, l, r, mismatch);

    if (operator === 'pow') {
      if (!isNumeric(a) || !isNumeric(b)) return mismatch();
      if (a.cat !== 'real') { diags.error('E-TYPE', `'**' needs a REAL or LREAL base, not ${a.k === 'lit' ? 'a whole number' : typeName(a)}`, node.l, 'write 2.0 ** n, or convert with INT_TO_REAL(...)'); return bad(); }
      const base = a.k === 'lit' ? coerce(l, hint?.cat === 'real' ? hint : T.REAL, node.l) : l;
      const exponent = concrete(r, node.r);
      return { op: 'binary', type: base.type, operator: 'pow', argType: base.type, l: base, r: coerce(exponent, exponent.type.cat === 'real' ? base.type : exponent.type, node.r) };
    }

    // Find the type both sides share.
    let type;
    if (a.k === 'lit' && b.k === 'lit') {
      type = a.cat === 'real' || b.cat === 'real' ? ANY_REAL_LIT : ANY_INT_LIT;
    } else if (a.k === 'lit') { type = b; l = coerce(l, b, node.l); } else if (b.k === 'lit') { type = a; r = coerce(r, a, node.r); }
    else if (widens(a, b)) { type = b; l = coerce(l, b, node.l); } else if (widens(b, a)) { type = a; r = coerce(r, a, node.r); }
    else {
      const extra = a.k === 'elem' && b.k === 'elem' && a.cat !== 'bool' && b.cat !== 'bool' ? `convert one side, for example with ${a.name}_TO_${b.name}(...)` : undefined;
      return mismatch(extra);
    }
    if (isBad(l) || isBad(r)) return bad();

    const lit = type.k === 'lit';
    if (comparison) {
      if (type.k !== 'elem' && type.k !== 'enum' && !lit) return mismatch('structures and arrays cannot be compared; compare their parts');
      if (type.k === 'elem' && type.cat === 'bool' && operator !== 'eq' && operator !== 'ne') return mismatch('BOOL can only be compared with = and <>');
      if (l.op === 'const' && r.op === 'const') {
        const x = l.value, y = r.value;
        const res = { eq: x == y, ne: x != y, lt: x < y, gt: x > y, le: x <= y, ge: x >= y }[operator];
        return { op: 'const', type: T.BOOL, value: res ? 1n : 0n };
      }
      if (lit) { l = concrete(l, node.l); r = concrete(r, node.r); type = l.type; }
      return { op: 'binary', type: T.BOOL, operator, argType: type, l, r };
    }

    if (LOGIC.has(operator)) {
      const ok = type.k === 'elem' && (type.cat === 'bool' || (type.cat === 'bit' && operator !== 'andthen' && operator !== 'orelse'));
      if (!ok) {
        diags.error('E-TYPE', `'${node.op}' works on BOOL${operator === 'andthen' || operator === 'orelse' ? '' : ' and bit strings'}, not ${typeName(a.k === 'lit' ? b : a)} and ${typeName(a.k === 'lit' ? a : b)}`, node,
          isInteger(type) ? 'compare first, for example (x > 0) AND (y > 0), or use WORD for bit masks' : undefined);
        return bad();
      }
    } else {
      if (!(lit || (type.k === 'elem' && (type.cat === 'int' || type.cat === 'real')))) {
        const extra = type.cat === 'bit' ? 'bit strings have no arithmetic; convert with WORD_TO_UINT or similar' : undefined;
        diags.error('E-TYPE', `'${node.op}' does not work on ${typeName(type)}${type.cat === 'bit' ? ', a bit string' : ''}`, node, extra);
        return bad();
      }
      if (operator === 'mod' && type.cat !== 'int') { diags.error('E-TYPE', 'MOD works on whole numbers only', node); return bad(); }
      if ((operator === 'div' || operator === 'mod') && operator === 'div' && r.op === 'const' && Number(r.value) === 0 && type.cat === 'int') {
        diags.error('E-DIV-ZERO', 'division by zero', node.r);
        return bad();
      }
    }

    if (l.op === 'const' && r.op === 'const') return fold(operator, type, l.value, r.value, node);
    return { op: 'binary', type, operator, argType: type, l, r };
  }

  // Constant folding gives the same answers as the running program would.
  function fold(operator, type, x, y, node) {
    if (type.cat === 'real') {
      if (typeof x !== 'number' || typeof y !== 'number') { x = Number(x); y = Number(y); }
      const v = { add: x + y, sub: x - y, mul: x * y, div: x / y }[operator];
      return { op: 'const', type, value: type.bits === 32 ? Math.fround(v) : v };
    }
    let v;
    switch (operator) {
      case 'add': v = x + y; break;
      case 'sub': v = x - y; break;
      case 'mul': v = x * y; break;
      case 'div':
        if (y === 0n) { diags.error('E-DIV-ZERO', 'division by zero', node.r); return bad(); }
        v = x / y; break;
      case 'mod': v = y === 0n ? 0n : x % y; break;
      case 'and': case 'andthen': v = x & y; break;
      case 'or': case 'orelse': v = x | y; break;
      case 'xor': v = x ^ y; break;
      default: v = 0n;
    }
    return { op: 'const', type, value: type.k === 'lit' ? v : wrapInt(type, v) };
  }

  function timeArithmetic(node, operator, l, r, mismatch) {
    const a = l.type, b = r.type;
    if ((operator === 'add' || operator === 'sub') && a === T.TIME && b === T.TIME) {
      if (l.op === 'const' && r.op === 'const') return { op: 'const', type: T.TIME, value: BigInt.asIntN(64, operator === 'add' ? l.value + r.value : l.value - r.value) };
      return { op: 'binary', type: T.TIME, operator, argType: T.TIME, l, r };
    }
    let time = l, factor = r, node2 = node.r;
    if (operator === 'mul' && b === T.TIME) { time = r; factor = l; node2 = node.l; }
    if ((operator === 'mul' || operator === 'div') && time.type === T.TIME && isNumeric(factor.type)) {
      factor = concrete(factor, node2);
      if (operator === 'div' && factor.op === 'const' && Number(factor.value) === 0) { diags.error('E-DIV-ZERO', 'division by zero', node2); return bad(); }
      return { op: 'binary', type: T.TIME, operator: operator === 'mul' ? 'timemul' : 'timediv', argType: factor.type, l: time, r: factor };
    }
    return mismatch('TIME can be added to or subtracted from TIME, and multiplied or divided by a number');
  }

  // ---------------------------------------------------------------- calls

  function callExpr(node, hint, scope) {
    if (node.callee.kind === 'name') {
      const key = up(node.callee.name);
      const pou = scope.pou?.lib ? null : pous.get(key);
      if (pou?.kind === 'function') return functionCall(node, pou, scope);
      const sym = lookup(node.callee.name, scope);
      if (!mayBeCalled(sym)) {
        const builtin = builtinCall(node, key, hint, scope);
        if (builtin) return builtin;
      }
      if (mayBeCalled(sym)) {
        diags.error('E-TYPE', 'a function block call is a statement and returns nothing', node, `call it on its own line, then read ${node.callee.name}.Q or another output`);
        return bad();
      }
      return unknownCall(node, scope);
    }
    diags.error('E-TYPE', 'a function block call is a statement and returns nothing', node, 'call it on its own line, then read its outputs');
    return bad();
  }

  function unknownCall(node, scope) {
    const name = node.callee.name;
    const pou = pous.get(up(name));
    if (pou?.kind === 'function_block') {
      diags.error('E-FB-TYPE', `${pou.name} is a function block type and cannot be called directly`, node, `declare an instance first (t1 : ${pou.name};) and call t1(...)`);
    } else if (pou) diags.error('E-TYPE', `${pou.name} is a PROGRAM; it runs once every scan and cannot be called`, node);
    else {
      const functions = [...pous.values()].filter((p) => p.kind === 'function').map((p) => p.name);
      const guess = closest(name, [...functions, ...Object.keys(BUILTINS), ...allNames(scope)]);
      diags.error('E-UNDECLARED', `there is no function or block called '${name}'`, node, guess ? `did you mean '${guess}'?` : undefined);
    }
    return bad();
  }

  // Matches arguments to formal names. Returns a Map of name -> argument.
  function matchArgs(node, scope, formals, what, rest = false) {
    const out = new Map();
    let ok = true, named = false;
    node.args.forEach((arg, i) => {
      if (arg.name === null) {
        // f(a = 1) with no variable `a` means the parameter a, not a comparison.
        const { kind, op, l } = arg.value;
        const meant = kind === 'binary' && op === '=' && l.kind === 'name' && !lookup(l.name, scope) && !enumValues.has(up(l.name))
          ? formals.find((f) => up(f) === up(l.name)) : undefined;
        if (meant) { diags.error('E-ASSIGN-EQ', `to give the parameter '${meant}' a value write ${meant} := value; '=' only compares`, arg); ok = false; return; }
        if (named) { diags.error('E-ARGS', 'a plain argument cannot follow a named one', arg); ok = false; return; }
        if (i >= formals.length && !rest) { ok = false; return; }
        out.set(i < formals.length ? formals[i] : `#${i}`, arg);
      } else {
        named = true;
        let name = formals.find((f) => up(f) === up(arg.name));
        if (!name && rest && /^IN\d+$/i.test(arg.name)) name = up(arg.name);
        if (!name) {
          const guess = closest(arg.name, formals);
          diags.error('E-PARAM', `${what} has no parameter '${arg.name}'`, { start: arg.start, end: arg.nameEnd }, guess ? `did you mean '${guess}'?` : `it has: ${formals.join(', ')}`);
          ok = false;
          return;
        }
        if (out.has(name)) { diags.error('E-ARGS', `'${name}' is given twice`, arg); ok = false; return; }
        out.set(name, arg);
      }
    });
    if (node.args.length > formals.length && !rest && node.args.every((a) => a.name === null)) {
      diags.error('E-ARGS', `${what} takes ${formals.length} argument${formals.length === 1 ? '' : 's'}, not ${node.args.length}`, node);
    }
    return ok ? out : null;
  }

  function functionCall(node, pou, scope) {
    const info = functionInfo(pou);
    calls.push([scope.pou?.name ?? null, pou.name, node]);
    const formals = info.params.map((p) => p.name);
    const given = matchArgs(node, scope, formals, pou.name);
    if (!given) return bad();
    const args = [], outputs = [];
    for (const p of info.params) {
      const arg = given.get(p.name);
      if (!arg) {
        if (p.section === 'inout') diags.error('E-INOUT', `${pou.name} needs a variable for its VAR_IN_OUT '${p.name}'`, node);
        continue;
      }
      if (arg.output !== (p.section === 'output') && arg.name !== null) {
        diags.error('E-ARGS', p.section === 'output' ? `'${p.name}' is an output; write ${p.name} => variable` : `'${p.name}' is an input; write ${p.name} := value`, arg);
        continue;
      }
      if (p.section === 'output') {
        const place = lvalue(arg.value, scope);
        if (writable(place, arg.value)) outputs.push(outputCopy(p, place, arg));
      } else if (p.section === 'inout') {
        const place = byReference(p, arg.value, scope);
        if (place) args.push({ param: p, place, byRef: true });
      } else if (p.type.k === 'elem' || p.type.k === 'enum') {
        args.push({ param: p, value: value(arg.value, p.type, scope, `pass '${p.name}'`) });
      } else {
        const place = aggregate(arg.value, p.type, scope);
        if (place) args.push({ param: p, place });
      }
    }
    return { op: 'call', type: info.ret.type, fn: info, args, outputs };
  }

  function byReference(param, node, scope) {
    const place = lvalue(node, scope);
    if (!writable(place, node)) return null;
    if (place.bit !== null) { diags.error('E-INOUT', 'a single bit cannot be passed to VAR_IN_OUT', node); return null; }
    if (param.type !== ERR && !sameType(place.type, param.type)) { diags.error('E-TYPE', `VAR_IN_OUT '${param.name}' needs exactly ${typeName(param.type)}, not ${typeName(place.type)}`, node); return null; }
    return place;
  }

  function outputCopy(param, place, arg) {
    let negated = false;
    if (arg.negated) {
      if (param.type === T.BOOL) negated = true;
      else diags.error('E-TYPE', 'NOT before => needs a BOOL output', arg);
    }
    if (param.type !== ERR && !(param.type.k === 'elem' || param.type.k === 'enum' ? widens(param.type, place.type) : sameType(param.type, place.type))) {
      diags.error('E-TYPE', `output '${param.name}' is ${typeName(param.type)} and does not fit in ${typeName(place.type)}`, arg.value);
    }
    return { param, place, negated };
  }

  function aggregate(node, type, scope) {
    const ir = expr(node, type, scope);
    if (isBad(ir)) return null;
    if (ir.op !== 'load' || !sameType(ir.type, type)) { diags.error('E-TYPE', `a ${typeName(type)} variable is needed here, not ${typeName(ir.type)}`, node); return null; }
    return ir.place;
  }

  function builtinSpec(key) {
    let spec = Object.hasOwn(BUILTINS, key) ? BUILTINS[key] : undefined;
    const conversion = /^([A-Z]+)_TO_([A-Z]+)$/.exec(key);
    const truncTo = /^TRUNC_([A-Z]+)$/.exec(key);
    if (conversion && T[conversion[1]] && T[conversion[2]]) spec = { params: ['IN'], from: T[conversion[1]], to: T[conversion[2]] };
    else if (truncTo && T[truncTo[1]]?.cat === 'int') spec = { params: ['IN'], truncTo: T[truncTo[1]] };
    return spec;
  }

  function builtinCall(node, key, hint, scope) {
    const spec = builtinSpec(key);
    if (!spec) return null;

    const given = matchArgs(node, scope, spec.params, key, spec.rest);
    if (!given) return bad();
    const required = spec.rest ? spec.params.length : spec.params.length;
    if (given.size < required || node.args.some((a) => a.output)) {
      if (node.args.length <= spec.params.length || spec.rest) diags.error('E-ARGS', `${key} takes ${spec.rest ? 'at least ' : ''}${required} argument${required === 1 ? '' : 's'}`, node);
      return bad();
    }
    if (node.args.length > spec.params.length && !spec.rest) return bad();
    const nodes = spec.rest ? inOrder(node, key, spec, given) : spec.params.map((p) => given.get(p).value);
    if (!nodes) return bad();

    if (spec.from) {
      const arg = value(nodes[0], spec.from, scope, `use ${key}`);
      if (isBad(arg)) return arg;
      return { op: 'convert', type: spec.to, from: spec.from, arg, explicit: true };
    }
    if (key === 'TIME') return { op: 'timeNow', type: T.TIME };
    if (key === 'TRUNC' || spec.truncTo) {
      const arg = concrete(expr(nodes[0], null, scope), nodes[0]);
      if (isBad(arg)) return arg;
      if (arg.type.cat !== 'real') { diags.error('E-TYPE', `${key} needs a REAL or LREAL, not ${typeName(arg.type)}`, nodes[0]); return bad(); }
      const type = spec.truncTo ?? (hint?.k === 'elem' && hint.cat === 'int' ? hint : T.DINT);
      return { op: 'builtin', type, name: 'TRUNC', args: [arg] };
    }
    if (REAL_FUNCTIONS.has(key)) {
      let arg = expr(nodes[0], hint?.cat === 'real' ? hint : T.REAL, scope);
      if (arg.type.k === 'lit') arg = coerce(arg, hint?.cat === 'real' ? hint : T.REAL, nodes[0]);
      if (isBad(arg)) return arg;
      if (arg.type.cat !== 'real') { diags.error('E-TYPE', `${key} needs a REAL or LREAL, not ${typeName(arg.type)}`, nodes[0], `convert with ${arg.type.name}_TO_REAL(...)`); return bad(); }
      return { op: 'builtin', type: arg.type, name: key, args: [arg] };
    }
    if (key === 'EXPT') return binary({ kind: 'binary', op: '**', l: nodes[0], r: nodes[1], start: node.start, end: node.end }, hint, scope);
    if (key === 'ABS') {
      let arg = expr(nodes[0], hint, scope);
      if (isBad(arg)) return arg;
      if (arg.type.k === 'lit') arg = isNumeric(hint ?? ERR) ? coerce(arg, hint, nodes[0]) : concrete(arg, nodes[0]);
      if (!(arg.type.k === 'elem' && (arg.type.cat === 'int' || arg.type.cat === 'real'))) { diags.error('E-TYPE', `ABS needs a number, not ${typeName(arg.type)}`, nodes[0]); return bad(); }
      return { op: 'builtin', type: arg.type, name: 'ABS', args: [arg] };
    }
    if (key === 'SHL' || key === 'SHR' || key === 'ROL' || key === 'ROR') {
      let arg = expr(nodes[0], hint, scope);
      if (arg.type.k === 'lit') arg = coerce(arg, hint?.cat === 'bit' ? hint : T.DWORD, nodes[0]);
      const amount = concrete(expr(nodes[1], T.DINT, scope), nodes[1]);
      if (isBad(arg) || isBad(amount)) return bad();
      if (!(arg.type.k === 'elem' && (arg.type.cat === 'bit' || arg.type.cat === 'int'))) { diags.error('E-TYPE', `${key} needs a bit string, not ${typeName(arg.type)}`, nodes[0]); return bad(); }
      if (!(amount.type.cat === 'int')) { diags.error('E-TYPE', `${key} needs a whole number of places`, nodes[1]); return bad(); }
      return { op: 'builtin', type: arg.type, name: key, args: [arg, amount] };
    }
    // MIN, MAX, LIMIT, SEL, MUX: several values of one shared type.
    let selector = null, first = 0;
    if (key === 'SEL') { selector = value(nodes[0], T.BOOL, scope, 'select with G'); first = 1; }
    if (key === 'MUX') {
      selector = concrete(expr(nodes[0], T.DINT, scope), nodes[0]);
      if (!isBad(selector) && selector.type.cat !== 'int') { diags.error('E-TYPE', 'MUX needs a whole number to choose with', nodes[0]); return bad(); }
      first = 1;
    }
    const list = nodes.slice(first);
    const irs = list.map((n) => expr(n, hint, scope));
    if (irs.some(isBad) || (selector && isBad(selector))) return bad();
    let type = irs.find((x) => x.type.k !== 'lit')?.type;
    for (const x of irs) if (type && x.type.k !== 'lit' && widens(type, x.type)) type = x.type;
    if (!type) {
      const real = irs.some((x) => x.type.cat === 'real');
      type = hint?.k === 'elem' && (real ? hint.cat === 'real' : hint.cat === 'int' || hint.cat === 'real') ? hint : real ? T.REAL : T.DINT;
    }
    if ((key === 'SEL' || key === 'MUX') && type.k !== 'elem' && type.k !== 'enum') {
      diags.error('E-TYPE', `${key} cannot choose between structures or arrays`, node, 'use IF and assign each one');
      return bad();
    }
    const args = irs.map((x, i) => coerce(x, type, list[i], `use ${key}`));
    if (args.some(isBad)) return bad();
    if (key !== 'SEL' && key !== 'MUX' && !(type.k === 'elem' && type.cat !== 'bool')) { diags.error('E-TYPE', `${key} cannot compare ${typeName(type)}`, node); return bad(); }
    return { op: 'builtin', type, name: key, args: selector ? [selector, ...args] : args };
  }

  // The arguments of MIN, MAX or MUX in the order of their inputs, however they
  // were written. MUX numbers its inputs from 0 after K; the others from 1.
  function inOrder(node, key, spec, given) {
    const mux = key === 'MUX';
    const slots = new Map();
    for (const [name, arg] of given) {
      let at = spec.params.indexOf(name);
      if (name.startsWith('#')) at = Number(name.slice(1));
      else if (at < 0) at = Number(name.slice(2)) + (mux ? 1 : -1);
      if (at < 0 || slots.has(at)) { diags.error('E-ARGS', `'${arg.name ?? name}' of ${key} is given twice`, arg); return null; }
      slots.set(at, arg.value);
    }
    for (let at = 0; at < slots.size; at++) {
      if (slots.has(at)) continue;
      const missing = mux && at === 0 ? 'K' : `IN${mux ? at - 1 : at + 1}`;
      diags.error('E-ARGS', `${key} is missing ${missing}; its inputs are numbered without gaps`, node);
      return null;
    }
    return Array.from({ length: slots.size }, (_, at) => slots.get(at));
  }

  function fbCall(node, scope) {
    const place = lvalue(node.callee, scope);
    if (!place) return null;
    if (place.type.k !== 'fb') {
      diags.error('E-TYPE', `'${place.name}' is ${typeName(place.type)}, which cannot be called`, node);
      return null;
    }
    const fb = place.type;
    calls.push([scope.pou?.name ?? null, fb.name, node]);
    const params = fb.fields.filter((f) => f.section === 'input' || f.section === 'output' || f.section === 'inout');
    if (node.args.some((a) => a.name === null)) {
      diags.error('E-ARGS', `name each parameter when calling ${fb.name}`, node, `for example ${place.name}(${params[0]?.name ?? 'IN'} := ...)`);
      return null;
    }
    const given = matchArgs(node, scope, params.map((p) => p.name), fb.name);
    if (!given) return null;
    const inputs = [], inouts = [], outputs = [];
    for (const p of params) {
      const arg = given.get(p.name);
      if (!arg) {
        if (p.section === 'inout') diags.error('E-INOUT', `${fb.name} needs a variable for its VAR_IN_OUT '${p.name}'`, node);
        continue;
      }
      if (arg.output !== (p.section === 'output')) {
        diags.error('E-ARGS', p.section === 'output' ? `'${p.name}' is an output; write ${p.name} => variable` : `'${p.name}' is an input; write ${p.name} := value`, arg);
        continue;
      }
      if (p.section === 'output') {
        const target = lvalue(arg.value, scope);
        if (writable(target, arg.value)) outputs.push(outputCopy(p, target, arg));
      } else if (p.section === 'inout') {
        const target = byReference(p, arg.value, scope);
        if (target) inouts.push({ param: p, place: target });
      } else if (p.type.k === 'elem' || p.type.k === 'enum') {
        inputs.push({ param: p, value: value(arg.value, p.type, scope, `pass '${p.name}'`) });
      } else {
        const src = aggregate(arg.value, p.type, scope);
        if (src) inputs.push({ param: p, place: src });
      }
    }
    return { op: 'fbcall', instance: place, fb, inputs, inouts, outputs };
  }

  // ---------------------------------------------------------------- statements

  function newStatement(node, scope) {
    if (scope.pou.lib) return -1;
    const { line, col } = position(node);
    const end = diags.position(Math.max(node.start, node.end - 1));
    statements.push({ line, col, endLine: end.line, pou: scope.pou.name });
    return statements.length - 1;
  }

  function block(list, scope) {
    return list.map((s) => statement(s, scope)).filter(Boolean);
  }

  function condition(node, scope) {
    const ir = expr(node, T.BOOL, scope);
    if (isBad(ir)) return ir;
    if (ir.type !== T.BOOL) {
      diags.error('E-COND', `the condition must be BOOL, not ${typeName(ir.type.k === 'lit' ? concrete(ir, node).type : ir.type)}`, node,
        ir.type.cat === 'int' ? 'compare it, for example x <> 0' : undefined);
      return bad();
    }
    return ir;
  }

  function statement(s, scope) {
    switch (s.kind) {
      case 'assign': {
        const stmt = newStatement(s, scope);
        let place;
        if (s.target.kind === 'name' && scope.pou.kind === 'function' && up(s.target.name) === up(scope.pou.name)) place = placeOf(scope.result);
        else place = lvalue(s.target, scope);
        if (!writable(place, s.target)) { expr(s.value, place?.type, scope); return null; }
        if (place.type.k === 'elem' || place.type.k === 'enum') {
          return { op: 'assign', stmt, place, value: value(s.value, place.type, scope, `assign to '${place.name}'`) };
        }
        if (place.type.k === 'fb') { diags.error('E-TYPE', 'a function block instance cannot be assigned', s.target); return null; }
        const src = aggregate(s.value, place.type, scope);
        return src ? { op: 'copy', stmt, dst: place, src, size: place.type.size } : null;
      }
      case 'callStmt': {
        const stmt = newStatement(s, scope);
        const callee = s.call.callee;
        if (callee.kind === 'name') {
          const sym = lookup(callee.name, scope);
          const key = up(callee.name);
          const own = scope.pou.kind === 'function' && key === up(scope.pou.name);
          if (!mayBeCalled(sym)) {
            const pou = scope.pou.lib ? null : pous.get(key);
            if (pou?.kind === 'function' && (!sym || own)) { const ir = functionCall(s.call, pou, scope); return isBad(ir) ? null : { op: 'eval', stmt, expr: ir }; }
            if (builtinSpec(key)) {
              diags.error('E-EFFECT', `${key} only works out a value, so on a line of its own it has no effect`, s.call, `assign the result, for example x := ${key}(...)`);
              return null;
            }
            if (!sym || own) { unknownCall(s.call, scope); return null; }
          }
        }
        const call = fbCall(s.call, scope);
        return call ? { ...call, stmt } : null;
      }
      case 'if': {
        const stmt = newStatement(s, scope);
        const branches = s.branches.map((b, i) => ({ stmt: i ? newStatement(b.cond, scope) : stmt, cond: condition(b.cond, scope), body: block(b.body, scope) }));
        return { op: 'if', stmt, branches, else: s.else ? block(s.else, scope) : null };
      }
      case 'case': return caseStatement(s, scope);
      case 'for': return forStatement(s, scope);
      case 'while': {
        const stmt = newStatement(s, scope);
        const cond = condition(s.cond, scope);
        scope.loops++;
        const body = block(s.body, scope);
        scope.loops--;
        return { op: 'while', stmt, cond, body };
      }
      case 'repeat': {
        scope.loops++;
        const body = block(s.body, scope);
        scope.loops--;
        const stmt = newStatement(s.untilSpan, scope);
        return { op: 'repeat', stmt, until: condition(s.until, scope), body };
      }
      case 'exit': case 'continue': {
        if (!scope.loops) { diags.error('E-EXIT', `${up(s.kind)} can only be used inside a loop`, s); return null; }
        return { op: s.kind, stmt: newStatement(s, scope) };
      }
      case 'return': return { op: 'return', stmt: newStatement(s, scope) };
      default: return null;
    }
  }

  function caseStatement(s, scope) {
    const stmt = newStatement(s, scope);
    let selector = concrete(expr(s.selector, null, scope), s.selector);
    const t = selector.type;
    if (!isBad(selector) && !(t.k === 'enum' || (t.k === 'elem' && (t.cat === 'int' || t.cat === 'bit')))) {
      diags.error('E-CASE', `CASE needs a whole number or an enumeration, not ${typeName(t)}`, s.selector);
      selector = bad();
    }
    const used = [];
    const clauses = s.clauses.map((clause) => {
      const ranges = [];
      for (const label of clause.labels) {
        const read = (n) => {
          const ir = coerce(expr(n, selector.type, scope), selector.type, n);
          if (isBad(ir)) return null;
          if (ir.op !== 'const') { diags.error('E-CASE', 'a CASE label must be a constant', n); return null; }
          return ir.value;
        };
        const lo = read(label.lo);
        const hi = label.hi ? read(label.hi) : lo;
        if (lo === null || hi === null) continue;
        if (hi < lo) { diags.error('E-CASE', `the range ${lo}..${hi} is empty`, label.lo); continue; }
        const clash = used.find(([a, b]) => lo <= b && hi >= a);
        if (clash) {
          const shown = selector.type.k === 'enum' ? selector.type.values.find((v) => v.value === lo)?.name : lo;
          diags.error('E-CASE', `the label ${shown} is already handled above`, label.lo);
        }
        used.push([lo, hi]);
        ranges.push([lo, hi]);
      }
      return { ranges, body: block(clause.body, scope) };
    });
    if (!s.else && selector.type.k === 'enum') {
      const missing = selector.type.values.filter((v) => !used.some(([a, b]) => v.value >= a && v.value <= b));
      if (missing.length) diags.warn('W-CASE', `this CASE does nothing for ${missing.map((v) => v.name).join(', ')}`, s.selector, 'add the missing labels or an ELSE');
    }
    return { op: 'case', stmt, selector, clauses, else: s.else ? block(s.else, scope) : null };
  }

  function forStatement(s, scope) {
    const stmt = newStatement(s, scope);
    const place = lvalue(s.counter, scope);
    const type = place?.type;
    let ok = writable(place, s.counter);
    if (ok && !(type.k === 'elem' && type.cat === 'int')) { diags.error('E-FOR', `the FOR counter must be an integer variable, not ${typeName(type)}`, s.counter); ok = false; }
    const bound = (n) => (ok ? value(n, type, scope, 'use this as a loop bound') : bad());
    const from = bound(s.from), to = bound(s.to);
    let step = { op: 'const', type: type ?? T.INT, value: 1n };
    if (s.by && ok) {
      // a negative step is meaningful for unsigned counters too
      const raw = concrete(expr(s.by, type.signed ? type : T.LINT, scope), s.by);
      if (!isBad(raw)) {
        if (raw.type.cat !== 'int') diags.error('E-FOR', 'the BY step must be a whole number', s.by);
        else if (raw.op === 'const' && raw.value === 0n) diags.error('E-FOR', 'a step of 0 would loop for ever', s.by);
        else step = raw.op === 'const' ? { op: 'const', type: T.LINT, value: raw.value } : coerce(raw, T.LINT, s.by);
      }
    } else step = { op: 'const', type: T.LINT, value: 1n };
    scope.loops++;
    const body = block(s.body, scope);
    scope.loops--;
    if (ok && writesTo(s.body, s.counter.name)) diags.warn('W-FOR', `the loop body changes its own counter '${s.counter.name}'`, s.counter);
    return ok ? { op: 'for', stmt, counter: place, from, to, step, body, type } : null;
  }

  function writesTo(list, name) {
    return list.some((s) => {
      if (s.kind === 'assign') return s.target.kind === 'name' && up(s.target.name) === up(name);
      if (s.kind === 'if') return s.branches.some((b) => writesTo(b.body, name)) || (s.else && writesTo(s.else, name));
      if (s.kind === 'case') return s.clauses.some((c) => writesTo(c.body, name)) || (s.else && writesTo(s.else, name));
      if (s.body) return writesTo(s.body, name);
      return false;
    });
  }

  // ---------------------------------------------------------------- blocks

  function functionInfo(pou) {
    if (pou.info) return pou.info;
    const unit = pou.unit;
    const info = { name: pou.name, lib: pou.lib, id: 0, params: [], symbols: new Map(), ret: null, address: 0, size: 0, body: null, unit };
    pou.info = info;
    let size = 0;
    const place = (bytes, align) => { size = alignUp(size, align); const at = size; size += bytes; return at; };
    const retType = resolveType(unit.returnType);
    if (retType !== ERR && retType.k !== 'elem' && retType.k !== 'enum') diags.error('E-TYPE', 'a FUNCTION can return only a single value', unit.returnType, 'use VAR_OUTPUT or VAR_IN_OUT for arrays and structures');
    info.ret = { name: pou.name, upper: up(pou.name), type: retType.k === 'elem' || retType.k === 'enum' ? retType : ERR, section: 'return', root: 'abs', offset: 0, node: unit.id, used: true };
    info.ret.offset = place(info.ret.type === ERR ? 4 : info.ret.type.size, info.ret.type === ERR ? 4 : info.ret.type.align);
    info.symbols.set(info.ret.upper, info.ret);
    withConstants(new Map(), () => { for (const block of unit.blocks) {
      if (block.kind === 'VAR_EXTERNAL') { checkExternal(block); continue; }
      if (block.kind === 'VAR_GLOBAL') { diags.error('E-SCOPE', 'VAR_GLOBAL belongs outside every block', block); continue; }
      for (const sym of declare(block, pou, 'abs', place)) {
        if (info.symbols.has(sym.upper)) { diags.error('E-DUPLICATE', `'${sym.name}' is declared twice`, sym.node); continue; }
        info.symbols.set(sym.upper, sym);
        if (['input', 'output', 'inout'].includes(sym.section)) info.params.push(sym);
      }
    } });
    // Now the frame has a size, move it to its real address.
    info.size = alignUp(size, 8);
    info.address = alloc(info.size, 8);
    info.template = alloc(info.size, 8);
    for (const sym of info.symbols.values()) if (sym.root === 'abs' && !sym.located && !(sym.constant)) sym.offset += info.address;
    for (const sym of info.symbols.values()) {
      if (sym.section === 'return' || sym.constant || sym.byRef || sym.located || sym.type === ERR) continue;
      images.push({ address: sym.offset - info.address + info.template, type: sym.type, init: sym.init });
    }
    images.push({ address: info.template + (info.ret.offset - info.address), type: info.ret.type === ERR ? T.DINT : info.ret.type, init: startOf(unit.returnType) });
    return info;
  }

  function checkBody(unit, scope) {
    return block(unit.body, scope);
  }

  // Globals first: array bounds and starting values may use global constants.
  const globalPlace = (bytes, align) => alloc(bytes, align);
  for (const blockNode of globalBlocks) {
    for (const d of blockNode.decls) {
      const single = { ...blockNode, decls: [d] };
      for (const sym of declare(single, null, 'abs', globalPlace)) {
        if (globals.has(sym.upper)) { diags.error('E-DUPLICATE', `'${sym.name}' is declared twice`, sym.node); continue; }
        globals.set(sym.upper, sym);
        if (!sym.constant && !sym.located && sym.type !== ERR) images.push({ address: sym.offset, type: sym.type, init: sym.init });
        if (sym.located && sym.init !== undefined) images.push({ address: sym.offset, type: sym.type, init: sym.init, bit: sym.bit });
      }
    }
  }
  for (const [key, t] of types) if (!t.type) resolveNamed({ name: t.decl.name, start: t.decl.start, end: t.decl.end });
  for (const p of pous.values()) if (p.kind === 'function_block') fbType(p, p.unit.id);
  for (const p of pous.values()) if (p.kind === 'function') functionInfo(p);

  const programs = [];
  for (const p of pous.values()) {
    if (p.kind !== 'program') continue;
    const symbols = new Map();
    const temps = [];
    let tempStart = null, tempEnd = null;
    const blocks = [...p.unit.blocks].sort((a, b) => (a.kind === 'VAR_TEMP') - (b.kind === 'VAR_TEMP'));
    withConstants(new Map(), () => { for (const b of blocks) {
      if (b.kind === 'VAR_EXTERNAL') { checkExternal(b); continue; }
      if (b.kind !== 'VAR' && b.kind !== 'VAR_TEMP') {
        diags.error('E-SCOPE', `a PROGRAM cannot have ${b.kind}`, b, 'use AT addresses for inputs and outputs, or VAR_GLOBAL');
        continue;
      }
      if (b.kind === 'VAR_TEMP' && tempStart === null) tempStart = alloc(0, 8);
      for (const sym of declare(b, p, 'abs', (bytes, align) => alloc(bytes, align))) {
        if (symbols.has(sym.upper)) { diags.error('E-DUPLICATE', `'${sym.name}' is declared twice`, sym.node); continue; }
        symbols.set(sym.upper, sym);
        if (sym.type === ERR || sym.constant) continue;
        if (!sym.located || sym.init !== undefined) images.push({ address: sym.offset, type: sym.type, init: sym.init, bit: sym.located ? sym.bit : undefined });
        if (sym.section === 'temp') temps.push(sym);
      }
    } });
    if (tempStart !== null) tempEnd = alloc(0, 8);
    programs.push({ name: p.name, lib: false, symbols, unit: p.unit, temps: tempStart === null ? null : { address: tempStart, size: tempEnd - tempStart, symbols: temps } });
  }

  // Bodies.
  const functions = [];
  for (const p of pous.values()) {
    if (p.kind !== 'function') continue;
    const info = p.info;
    info.id = functions.length;
    functions.push(info);
    info.body = checkBody(p.unit, { symbols: info.symbols, pou: p, loops: 0, result: info.ret });
  }
  const blocks = [];
  for (const p of pous.values()) {
    if (p.kind !== 'function_block') continue;
    const type = p.fbType;
    if (!type) continue;
    type.id = blocks.length;
    blocks.push(type);
    type.body = checkBody(p.unit, { symbols: type.byName, pou: p, loops: 0 });
  }
  for (const prog of programs) {
    const p = pous.get(up(prog.name));
    prog.body = checkBody(prog.unit, { symbols: prog.symbols, pou: p, loops: 0 });
  }
  if (!programs.length && !diags.failed) diags.error('E-NO-PROGRAM', 'there is no PROGRAM, so nothing would run', { start: 0, end: 1 }, 'wrap your statements in PROGRAM ... END_PROGRAM');

  // Recursion would need a stack of frames, which ST does not allow.
  const graph = new Map();
  for (const [from, to, node] of calls) {
    if (!from) continue;
    if (!graph.has(up(from))) graph.set(up(from), []);
    graph.get(up(from)).push([up(to), to, node]);
  }
  const state = new Map();
  const visit = (name) => {
    state.set(name, 1);
    for (const [to, shown, node] of graph.get(name) ?? []) {
      if (state.get(to) === 1) diags.error('E-RECURSION', `'${shown}' calls itself, directly or through another block`, node, 'ST does not allow recursion; use a loop');
      else if (!state.has(to)) visit(to);
    }
    state.set(name, 2);
  };
  for (const name of graph.keys()) if (!state.has(name)) visit(name);

  // Unused variables in the user's own blocks.
  const unused = (symbols) => {
    for (const s of symbols) {
      if (!s.used && s.section !== 'input' && s.section !== 'output' && !s.located && s.type !== ERR) diags.warn('W-UNUSED', `'${s.name}' is never used`, s.node);
    }
  };
  for (const f of functions) if (!f.lib) unused(f.symbols.values());
  for (const b of blocks) if (!b.lib) unused(b.fields);
  for (const p of programs) unused(p.symbols.values());

  return { programs, functions, blocks, globals, statements, images, end: top };
}
