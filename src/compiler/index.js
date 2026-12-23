// The compiler's front door.
import { Diagnostics, formatDiagnostic } from './diagnostics.js';
import { tokenize } from './lexer.js';
import { parse } from './parser.js';
import { check } from './check.js';
import { STDLIB } from './stdlib.js';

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
    const { units } = parse(tokens, diags);
    // After a syntax error the later checks would only report its consequences.
    if (!diags.failed) program = check(units, standardLibrary(), diags, source.length);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    diags.error('E-TOO-DEEP', 'this program is nested too deeply to compile', { start: 0, end: 1 });
  }
  return { diagnostics: diags.sorted(), program: diags.failed ? null : program };
}
