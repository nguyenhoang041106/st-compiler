// The compiler's front door.
import { Diagnostics, formatDiagnostic } from './diagnostics.js';
import { tokenize } from './lexer.js';
import { parse } from './parser.js';
import { check } from './check.js';
import { STDLIB } from './stdlib.js';
import { generate } from './codegen.js';
import { describe } from './meta.js';

export { formatDiagnostic };

let library = null;
function standardLibrary() {
  if (!library) {
    const diags = new Diagnostics(STDLIB);
    library = parse(tokenize(STDLIB, diags), diags).units;
    if (diags.list.length) throw new Error(`standard library: ${diags.list[0].message}`);
  }
  return library;
}

export function analyse(source) {
  const diags = new Diagnostics(source);
  let program = null;
  try {
    const tokens = tokenize(source, diags);
    // A comment left open swallows the rest of the file, so anything the parser
    // said about the missing end would only be noise.
    if (diags.list.some((d) => d.code === 'E-COMMENT')) return { diagnostics: diags.sorted(), program: null };
    const { units } = parse(tokens, diags);
    // After a syntax error the later checks would only report its consequences.
    if (!diags.failed) program = check(units, standardLibrary(), diags, source.length);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    diags.error('E-TOO-DEEP', 'this program is nested too deeply to compile', { start: 0, end: 1 });
  }
  return { diagnostics: diags.sorted(), program: diags.failed ? null : program };
}

// Source in, WebAssembly out. `debug` adds the calls the debugger needs.
export function compile(source, options = {}) {
  const { diagnostics, program } = analyse(source);
  if (!program) return { ok: false, diagnostics };
  let code;
  try {
    code = generate(program, options);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    const d = { severity: 'error', code: 'E-TOO-BIG', message: 'this program is too large or too deeply nested to compile', start: 0, end: 1, line: 1, col: 1 };
    return { ok: false, diagnostics: [...diagnostics, d] };
  }
  return { ok: true, diagnostics, wasm: code.wasm, wat: code.wat, meta: { ...describe(program, code.pous, program.statements, code.faults), debug: options.debug ?? true } };
}
