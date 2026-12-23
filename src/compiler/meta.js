// A plain description of where every variable lives, for the watch table, the
// debugger and tests. Nothing in it refers back to the compiler.

export function describe(program, pous, statements, faults) {
  const cache = new Map();
  const type = (t) => {
    if (cache.has(t)) return cache.get(t);
    let out;
    if (t.k === 'elem') out = { k: 'elem', name: t.name };
    else if (t.k === 'enum') out = { k: 'enum', name: t.name, values: t.values.map((v) => ({ name: v.name, value: Number(v.value) })) };
    else if (t.k === 'array') out = { k: 'array', dims: t.dims, stride: t.stride, elem: type(t.elem) };
    else if (t.k === 'struct') out = { k: 'struct', name: t.name, fields: t.fields.map((f) => ({ name: f.name, offset: f.offset, type: type(f.type) })) };
    else if (t.k === 'fb') {
      out = { k: 'fb', name: t.name, lib: !!t.lib, fields: [] };
      cache.set(t, out);
      out.fields = t.fields.filter((f) => !f.constant && f.type.k !== 'error')
        .map((f) => ({ name: f.name, offset: f.offset, section: f.section, byRef: f.byRef, type: type(f.type) }));
    }
    cache.set(t, out);
    return out;
  };
  const variable = (s) => ({ name: s.name, section: s.section, address: s.offset, type: type(s.type), bit: s.bit ?? null, located: s.located ?? null, byRef: !!s.byRef });
  const variables = (symbols) => [...symbols].filter((s) => s.type.k !== 'error' && !(s.constant && s.value !== undefined)).map(variable);
  return {
    globals: variables(program.globals.values()),
    programs: program.programs.map((p) => ({ name: p.name, vars: variables(p.symbols.values()) })),
    functions: program.functions.filter((f) => !f.lib).map((f) => ({ name: f.name, vars: variables(f.symbols.values()) })),
    blocks: program.blocks.filter((b) => !b.lib).map((b) => ({ name: b.name, type: type(b) })),
    pous,
    statements,
    faults,
  };
}
