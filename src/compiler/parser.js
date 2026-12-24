// Recursive-descent parser. After a mistake it skips to the next statement or
// block end, so one typo gives one message and the rest is still checked.

const RESERVED = new Set(`PROGRAM END_PROGRAM FUNCTION END_FUNCTION FUNCTION_BLOCK END_FUNCTION_BLOCK
VAR VAR_INPUT VAR_OUTPUT VAR_IN_OUT VAR_TEMP VAR_GLOBAL VAR_EXTERNAL END_VAR CONSTANT RETAIN NON_RETAIN
TYPE END_TYPE STRUCT END_STRUCT ARRAY OF IF THEN ELSIF ELSE END_IF CASE END_CASE FOR TO BY DO END_FOR
WHILE END_WHILE REPEAT UNTIL END_REPEAT EXIT CONTINUE RETURN AND OR XOR NOT MOD TRUE FALSE AT
CONFIGURATION END_CONFIGURATION AND_THEN OR_ELSE`.split(/\s+/));

// Words that end a statement list.
const POU_ENDS = new Set(['END_PROGRAM', 'END_FUNCTION', 'END_FUNCTION_BLOCK']);
const CLOSERS = new Set(`END_PROGRAM END_FUNCTION END_FUNCTION_BLOCK END_IF ELSIF ELSE END_CASE END_FOR
END_WHILE UNTIL END_REPEAT END_VAR END_TYPE END_STRUCT`.split(/\s+/));

const POU_STARTS = new Set(['PROGRAM', 'FUNCTION', 'FUNCTION_BLOCK', 'TYPE', 'VAR_GLOBAL', 'CONFIGURATION']);
const VAR_KINDS = new Set(['VAR', 'VAR_INPUT', 'VAR_OUTPUT', 'VAR_IN_OUT', 'VAR_TEMP', 'VAR_GLOBAL', 'VAR_EXTERNAL']);

const BINARY = [
  ['OR', 'OR_ELSE'], ['XOR'], ['AND', '&', 'AND_THEN'], ['=', '<>'], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/', 'MOD'],
];

class ParseError extends Error {}

export function parse(tokens, diags) {
  let pos = 0;
  const peek = (k = 0) => tokens[Math.min(pos + k, tokens.length - 1)];
  const next = () => tokens[pos < tokens.length - 1 ? pos++ : pos];
  const prev = () => tokens[Math.max(0, pos - 1)];
  const is = (w) => peek().upper === w;
  const eat = (w) => (is(w) ? next() : null);
  const span = (from) => ({ start: from.start, end: Math.max(prev().end, from.end) });
  const shown = (t) => (t.type === 'eof' ? 'the end of the file' : `'${t.text}'`);

  function fail(code, message, node = peek(), hint) {
    diags.error(code, message, node, hint);
    throw new ParseError();
  }

  function expect(w, context) {
    if (is(w)) return next();
    return fail('E-EXPECT', `expected '${w}'${context ? ` ${context}` : ''}, found ${shown(peek())}`, peek());
  }

  // A missing THEN, DO or OF is reported and parsing carries on as if it were
  // there, so that the matching END_ is not reported as well.
  function keyword(w, context) {
    if (eat(w)) return;
    diags.error('E-EXPECT', `expected '${w}' ${context}, found ${shown(peek())}`, peek());
    const { line } = diags.position(peek().start);
    for (let k = 0; peek(k).type !== 'eof' && diags.position(peek(k).start).line === line; k++) {
      if (peek(k).upper !== w) continue;
      for (let i = 0; i <= k; i++) next();
      return;
    }
  }

  // A word followed by one of these is being declared, whatever the word is.
  const beingDeclared = () => [':', ',', 'AT'].includes(peek(1).upper);

  // A reserved word used as a variable name is reported once and then accepted.
  function declaredName() {
    const t = peek();
    if (t.type !== 'word' || !RESERVED.has(t.upper) || !beingDeclared()) return name('a variable name');
    diags.error('E-RESERVED', `'${t.text}' is a reserved word and cannot be used as a variable name`, t);
    next();
    return { name: t.text, start: t.start, end: t.end };
  }

  // A statement where a declaration was expected means END_VAR was left out.
  function looksLikeStatement() {
    if (['IF', 'CASE', 'FOR', 'WHILE', 'REPEAT'].includes(peek().upper)) return !beingDeclared();
    return peek().type === 'word' && !RESERVED.has(peek().upper) && [':=', '(', '.', '['].includes(peek(1).upper);
  }

  // A missing ';' is reported where it belongs and parsing carries on.
  function semicolon() {
    if (eat(';')) return;
    const at = prev().end;
    if (['=', '==', '!='].includes(peek().upper)) fail('E-EXPECT', `unexpected ${shown(peek())}`, peek());
    diags.error('E-SEMI', "missing ';' after this statement", { start: at, end: at + 1 });
  }

  function skipPast(stops) {
    while (peek().type !== 'eof' && !stops.has(peek().upper)) {
      if (next().upper === ';') return;
    }
  }

  function name(what) {
    const t = peek();
    if (t.type !== 'word') fail('E-EXPECT', `expected ${what}, found ${shown(t)}`, t);
    if (RESERVED.has(t.upper)) fail('E-RESERVED', `'${t.text}' is a reserved word and cannot be used as ${what}`, t);
    next();
    return { name: t.text, start: t.start, end: t.end };
  }

  // ---- declarations ----

  function typeSpec() {
    const t = peek();
    if (eat('ARRAY')) {
      expect('[', 'after ARRAY');
      const dims = [];
      do {
        const lo = expression();
        expect('..', 'between the array bounds');
        dims.push({ lo, hi: expression() });
      } while (eat(','));
      expect(']', 'after the array bounds');
      expect('OF', 'after the array bounds');
      return { kind: 'array', dims, elem: typeSpec(), ...span(t) };
    }
    if (eat('STRUCT')) {
      const fields = [];
      while (!is('END_STRUCT')) {
        if (peek().type === 'eof' || (POU_STARTS.has(peek().upper) && !beingDeclared())) expect('END_STRUCT', 'to close STRUCT');
        fields.push(varDecl());
      }
      next();
      return { kind: 'struct', fields, ...span(t) };
    }
    if (eat('(')) {
      const values = [];
      do {
        const v = name('an enumeration value');
        values.push({ ...v, value: eat(':=') ? expression() : null });
      } while (eat(','));
      expect(')', 'after the enumeration values');
      return { kind: 'enum', values, ...span(t) };
    }
    if (t.type === 'word' && (t.upper === 'STRING' || t.upper === 'WSTRING')) {
      fail('E-UNSUPPORTED', `${t.upper} is not supported by this compiler`, t, 'the supported types are BOOL, the integer, bit-string and real types, TIME, enumerations, structures and arrays');
    }
    if (t.type === 'word' && (t.upper === 'POINTER' || t.upper === 'REFERENCE' || t.upper === 'REF_TO')) {
      fail('E-UNSUPPORTED', 'pointers and references are not supported', t);
    }
    const n = name('a type name');
    return { kind: 'named', ...n };
  }

  function initializer() {
    const t = peek();
    if (eat('[')) {
      const items = [];
      do {
        if (is(']')) break;
        const e = initializer();
        if (e.kind === 'lit' && eat('(')) {
          const value = is(')') ? null : initializer();
          expect(')', 'to close the repeated value');
          items.push({ repeat: e, value });
        } else items.push({ repeat: null, value: e });
      } while (eat(','));
      expect(']', 'to close the array values');
      return { kind: 'arrayInit', items, ...span(t) };
    }
    // (field := value, ...) as opposed to a parenthesised expression
    if (is('(') && peek(1).type === 'word' && peek(2).upper === ':=') {
      next();
      const fields = [];
      do {
        const f = name('a field name');
        expect(':=', 'after the field name');
        fields.push({ ...f, value: initializer() });
      } while (eat(','));
      expect(')', 'to close the field values');
      return { kind: 'structInit', fields, ...span(t) };
    }
    return expression();
  }

  function varDecl() {
    const names = [];
    do {
      const n = declaredName();
      let at = null;
      if (eat('AT')) {
        if (peek().type !== 'direct') fail('E-ADDRESS', "AT must be followed by an address such as %IX0.0", peek());
        at = next();
      }
      names.push({ ...n, at });
    } while (eat(','));
    expect(':', 'before the type');
    const type = typeSpec();
    const init = eat(':=') ? initializer() : null;
    semicolon();
    return { names, type, init };
  }

  function varBlock() {
    const t = next();
    const block = { kind: t.upper, constant: false, decls: [], start: t.start, end: t.end };
    while (peek().upper === 'CONSTANT' || peek().upper === 'RETAIN' || peek().upper === 'NON_RETAIN') {
      if (next().upper === 'CONSTANT') block.constant = true;
    }
    while (!is('END_VAR')) {
      if (peek().type === 'eof' || ((POU_STARTS.has(peek().upper) || CLOSERS.has(peek().upper)) && !beingDeclared()) || looksLikeStatement()) {
        diags.error('E-EXPECT', `expected 'END_VAR' to close ${t.upper}, found ${shown(peek())}`, peek());
        return block;
      }
      try { block.decls.push(varDecl()); } catch (e) {
        if (!(e instanceof ParseError)) throw e;
        skipPast(new Set(['END_VAR', ...POU_STARTS]));
      }
    }
    next();
    return block;
  }

  function typeBlock() {
    next();
    const decls = [];
    while (!is('END_TYPE')) {
      if (peek().type === 'eof') expect('END_TYPE', 'to close TYPE');
      try {
        const n = name('a type name');
        expect(':', 'after the type name');
        const spec = typeSpec();
        const init = eat(':=') ? initializer() : null;
        semicolon();
        decls.push({ kind: 'type', ...n, spec, init });
      } catch (e) {
        if (!(e instanceof ParseError)) throw e;
        skipPast(new Set(['END_TYPE', 'PROGRAM', 'FUNCTION', 'FUNCTION_BLOCK']));
      }
    }
    next();
    return decls;
  }

  // ---- statements ----

  const openBlocks = [];                    // terminator sets of the blocks we are inside
  const endsAnOuterBlock = (w) => POU_ENDS.has(w) || openBlocks.some((set) => set.has(w));

  function statements(terminators) {
    openBlocks.push(terminators);
    try {
      return statementList(terminators);
    } finally {
      openBlocks.pop();
    }
  }

  function statementList(terminators) {
    const list = [];
    for (;;) {
      const t = peek();
      if (terminators.has(t.upper) || t.type === 'eof' || POU_STARTS.has(t.upper)) return list;
      if (CLOSERS.has(t.upper)) {
        // An outer block's END means one in here is missing; closeBlock says which.
        if (endsAnOuterBlock(t.upper)) return list;
        diags.error('E-EXPECT', `'${t.text}' does not match any open block here; expected ${[...terminators].map((w) => `'${w}'`).join(' or ')}`, t);
        next();
        eat(';');
        continue;
      }
      try {
        const s = statement();
        if (s) list.push(s);
      } catch (e) {
        if (!(e instanceof ParseError)) throw e;
        skipPast(new Set([...terminators, ...CLOSERS, ...POU_STARTS]));
      }
    }
  }

  function closeBlock(word) {
    if (!is(word) && CLOSERS.has(peek().upper)) {
      diags.error('E-EXPECT', `missing '${word}' before ${shown(peek())}`, peek());
      return;
    }
    expect(word, 'to close the block');
    eat(';');
  }

  // A case label list starts here: literal, name, or -literal followed by ':' ',' or '..'.
  function atCaseLabel() {
    let k = 0;
    if (peek().upper === '-') k = 1;
    const t = peek(k);
    if (!['int', 'word', 'qualified'].includes(t.type) || (t.type === 'word' && RESERVED.has(t.upper))) return false;
    let j = k + 1;
    while (peek(j).upper === '.' && peek(j + 1).type === 'word') j += 2;
    return [':', ',', '..'].includes(peek(j).upper);
  }

  // A label whose ':' was left out: a number, or one word followed by another.
  function atBareLabel() {
    const k = peek().upper === '-' ? 1 : 0;
    const t = peek(k);
    if (t.type === 'int' || t.type === 'qualified') return true;
    const after = peek(k + 1);
    return t.type === 'word' && !RESERVED.has(t.upper) && after.type === 'word' && !RESERVED.has(after.upper);
  }

  function caseBody() {
    const ends = new Set(['END_CASE', 'ELSE']);
    openBlocks.push(ends);
    const list = [];
    while (!ends.has(peek().upper) && !(CLOSERS.has(peek().upper) && endsAnOuterBlock(peek().upper)) && peek().type !== 'eof' && !POU_STARTS.has(peek().upper) && !atCaseLabel() && !atBareLabel()) {
      try {
        const s = statement();
        if (s) list.push(s);
      } catch (e) {
        if (!(e instanceof ParseError)) throw e;
        skipPast(new Set(['END_CASE', 'ELSE', ...POU_STARTS]));
      }
    }
    openBlocks.pop();
    return list;
  }

  function statement() {
    const t = peek();
    switch (t.upper) {
      case ';': next(); return null;
      case 'IF': {
        next();
        const branches = [];
        let otherwise = null;
        do {
          const cond = expression();
          keyword('THEN', 'after the condition');
          branches.push({ cond, body: statements(new Set(['ELSIF', 'ELSE', 'END_IF'])) });
        } while (eat('ELSIF'));
        if (eat('ELSE')) otherwise = statements(new Set(['END_IF']));
        const head = span(t);
        closeBlock('END_IF');
        return { kind: 'if', branches, else: otherwise, ...head };
      }
      case 'CASE': {
        next();
        const selector = expression();
        keyword('OF', 'after the CASE value');
        const clauses = [];
        let otherwise = null;
        while (!is('END_CASE') && !is('ELSE') && peek().type !== 'eof' && !(CLOSERS.has(peek().upper) && endsAnOuterBlock(peek().upper))) {
          if (!atCaseLabel() && !atBareLabel()) fail('E-EXPECT', `expected a CASE label or END_CASE, found ${shown(peek())}`, peek());
          const labels = [];
          do {
            const lo = expression();
            labels.push({ lo, hi: eat('..') ? expression() : null });
          } while (eat(','));
          if (!eat(':')) diags.error('E-EXPECT', `expected ':' after the CASE label, found ${shown(peek())}`, peek());
          clauses.push({ labels, body: caseBody() });
        }
        if (eat('ELSE')) { eat(':'); otherwise = statements(new Set(['END_CASE'])); }
        closeBlock('END_CASE');
        return { kind: 'case', selector, clauses, else: otherwise, start: t.start, end: selector.end };
      }
      case 'FOR': {
        next();
        const counter = name('the loop variable');
        expect(':=', 'after the loop variable');
        const from = expression();
        expect('TO', 'in the FOR statement');
        const to = expression();
        const by = eat('BY') ? expression() : null;
        keyword('DO', 'after the FOR range');
        const head = span(t);
        const body = statements(new Set(['END_FOR']));
        closeBlock('END_FOR');
        return { kind: 'for', counter: { kind: 'name', ...counter }, from, to, by, body, ...head };
      }
      case 'WHILE': {
        next();
        const cond = expression();
        keyword('DO', 'after the condition');
        const head = span(t);
        const body = statements(new Set(['END_WHILE']));
        closeBlock('END_WHILE');
        return { kind: 'while', cond, body, ...head };
      }
      case 'REPEAT': {
        next();
        const body = statements(new Set(['UNTIL']));
        const u = expect('UNTIL', 'in REPEAT');
        const until = expression();
        const untilSpan = span(u);
        eat(';');
        closeBlock('END_REPEAT');
        return { kind: 'repeat', body, until, untilSpan, start: t.start, end: t.end };
      }
      case 'EXIT': case 'CONTINUE': case 'RETURN':
        next();
        semicolon();
        return { kind: t.upper.toLowerCase(), start: t.start, end: t.end };
      default: break;
    }
    if (t.type !== 'word' && t.type !== 'direct') fail('E-EXPECT', `expected a statement, found ${shown(t)}`, t);
    if (RESERVED.has(t.upper)) fail('E-EXPECT', `'${t.text}' cannot start a statement`, t);
    const target = postfix();
    if (eat(':=')) {
      const value = expression();
      const s = { kind: 'assign', target, value, ...span(t) };
      semicolon();
      return s;
    }
    if (target.kind === 'call') {
      const s = { kind: 'callStmt', call: target, ...span(t) };
      semicolon();
      return s;
    }
    if (is('=')) fail('E-ASSIGN-EQ', "use ':=' to assign; '=' only compares", peek());
    return fail('E-EXPECT', `expected ':=' or '(' after '${source(target)}', found ${shown(peek())}`, peek());
  }

  const source = (node) => (node.kind === 'name' ? node.name : node.kind === 'member' ? `${source(node.obj)}.${node.field}` : node.kind === 'index' ? `${source(node.obj)}[...]` : 'this');

  // ---- expressions ----

  function expression(level = 0) {
    if (level === BINARY.length) return power();
    let left = expression(level + 1);
    for (;;) {
      const t = peek();
      if (t.upper === '==') fail('E-OPERATOR', "ST compares with '=', not '=='", t);
      if (t.upper === '!=') fail('E-OPERATOR', "ST writes 'not equal' as '<>', not '!='", t);
      if (t.upper === '&&') fail('E-OPERATOR', "ST writes 'and' as AND, not '&&'", t);
      if (t.upper === '||') fail('E-OPERATOR', "ST writes 'or' as OR, not '||'", t);
      if (!BINARY[level].includes(t.upper)) return left;
      next();
      const op = t.upper === '&' ? 'AND' : t.upper;
      const right = expression(level + 1);
      left = { kind: 'binary', op, l: left, r: right, start: left.start, end: right.end };
    }
  }

  // '**' binds less tightly than unary minus and NOT (IEC 61131-3), left to right.
  function power() {
    let left = unary();
    while (is('**')) {
      next();
      const right = unary();
      left = { kind: 'binary', op: '**', l: left, r: right, start: left.start, end: right.end };
    }
    return left;
  }

  function unary() {
    const t = peek();
    if (t.upper === '-' || t.upper === 'NOT' || t.upper === '+') {
      next();
      const arg = unary();
      if (t.upper === '+') return arg;
      return { kind: 'unary', op: t.upper, arg, start: t.start, end: arg.end };
    }
    if (t.upper === '!') fail('E-OPERATOR', "ST writes 'not' as NOT, not '!'", t);
    return postfix();
  }

  function postfix() {
    let node = primary();
    for (;;) {
      const t = peek();
      if (t.upper === '.') {
        next();
        const f = peek();
        if (f.type === 'int' || f.type === 'bitref') { next(); node = { kind: 'bit', obj: node, bit: Number(f.value), start: node.start, end: f.end }; continue; }
        const field = name('a member name');
        node = { kind: 'member', obj: node, field: field.name, fieldStart: field.start, start: node.start, end: field.end };
      } else if (t.upper === '[') {
        next();
        const indices = [];
        do indices.push(expression()); while (eat(','));
        expect(']', 'after the index');
        node = { kind: 'index', obj: node, indices, start: node.start, end: prev().end };
      } else if (t.upper === '(' && (node.kind === 'name' || node.kind === 'member' || node.kind === 'index')) {
        next();
        const args = [];
        if (!is(')')) {
          do {
            const first = peek();
            const negated = first.upper === 'NOT' && peek(2).upper === '=>';
            if (negated) next();
            if (peek().type === 'word' && (peek(1).upper === ':=' || peek(1).upper === '=>')) {
              const n = name('a parameter name');
              const output = next().upper === '=>';
              const value = expression();
              args.push({ name: n.name, output, negated, value, start: first.start, end: value.end, nameEnd: n.end });
            } else {
              const value = expression();
              args.push({ name: null, output: false, value, start: value.start, end: value.end });
            }
          } while (eat(','));
        }
        if (!is(')')) fail('E-EXPECT', `expected ')' or ',' in the argument list, found ${shown(peek())}`, peek());
        next();
        node = { kind: 'call', callee: node, args, start: node.start, end: prev().end };
      } else return node;
    }
  }

  function primary() {
    const t = peek();
    switch (t.type) {
      case 'int': next(); return { kind: 'lit', lit: 'int', value: t.value, typeName: t.typeName, start: t.start, end: t.end };
      case 'real': next(); return { kind: 'lit', lit: 'real', value: t.value, typeName: t.typeName, start: t.start, end: t.end };
      case 'time': next(); return { kind: 'lit', lit: 'time', value: t.value, start: t.start, end: t.end };
      case 'qualified': next(); return { kind: 'qualified', typeName: t.typeName, member: t.member, start: t.start, end: t.end };
      case 'direct': next(); return { kind: 'direct', address: t.value, text: t.text, start: t.start, end: t.end };
      case 'string': return fail('E-UNSUPPORTED', 'strings are not supported by this compiler', t);
      case 'word':
        if (t.upper === 'TRUE' || t.upper === 'FALSE') { next(); return { kind: 'lit', lit: 'bool', value: t.upper === 'TRUE', start: t.start, end: t.end }; }
        if (RESERVED.has(t.upper)) return fail('E-EXPECT', `expected a value, found '${t.text}'`, t);
        next();
        return { kind: 'name', name: t.text, start: t.start, end: t.end };
      default:
        if (t.upper === '(') {
          next();
          const e = expression();
          if (!is(')')) fail('E-EXPECT', `expected ')' to close the bracket, found ${shown(peek())}`, peek());
          next();
          return { ...e, start: t.start, end: prev().end, paren: true };
        }
        return fail('E-EXPECT', `expected a value, found ${shown(t)}`, t);
    }
  }

  // ---- top level ----

  function pou() {
    const t = next();
    const kind = t.upper.toLowerCase();
    const end = `END_${t.upper}`;
    const unit = { kind, blocks: [], body: [], start: t.start, end: t.end };
    try {
      unit.id = name(`a name for this ${t.upper}`);
      if (kind === 'function') {
        expect(':', 'before the return type');
        unit.returnType = typeSpec();
        eat(';');
      }
      while (VAR_KINDS.has(peek().upper)) unit.blocks.push(varBlock());
    } catch (e) {
      if (!(e instanceof ParseError)) throw e;
      while (peek().type !== 'eof' && !is(end) && !POU_STARTS.has(peek().upper)) next();
    }
    unit.body = statements(new Set([end]));
    if (!eat(end)) {
      diags.error('E-EXPECT', `expected '${end}', found ${shown(peek())}`, peek());
      if (POU_ENDS.has(peek().upper)) next();
    }
    unit.endSpan = { start: prev().start, end: prev().end };
    eat(';');
    return unit.id ? unit : null;
  }

  const units = [];
  let reportedStray = false;
  while (peek().type !== 'eof') {
    const t = peek();
    try {
      if (t.upper === 'TYPE') { units.push(...typeBlock()); reportedStray = false; }
      else if (t.upper === 'VAR_GLOBAL') { units.push({ kind: 'globals', block: varBlock() }); reportedStray = false; }
      else if (t.upper === 'PROGRAM' || t.upper === 'FUNCTION' || t.upper === 'FUNCTION_BLOCK') {
        const u = pou();
        if (u) units.push(u);
        reportedStray = false;
      } else if (t.upper === 'CONFIGURATION') {
        // Scheduling is fixed (every PROGRAM once per scan), so this is skipped.
        while (peek().type !== 'eof' && !eat('END_CONFIGURATION')) next();
        reportedStray = false;
      } else {
        if (!reportedStray) diags.error('E-EXPECT', `expected PROGRAM, FUNCTION_BLOCK, FUNCTION, TYPE or VAR_GLOBAL, found ${shown(t)}`, t);
        reportedStray = true;
        next();
      }
    } catch (e) {
      if (!(e instanceof ParseError)) throw e;
      next();
    }
  }
  return { units };
}
