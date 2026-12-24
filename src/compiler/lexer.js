// Turns source text into tokens. ST is case-insensitive, so every word carries
// its upper-case form for comparisons and its original text for messages.

const OPERATORS = [':=', '=>', '<>', '<=', '>=', '**', '..', '==', '!=', '&&', '||',
  '=', '<', '>', '+', '-', '*', '/', '(', ')', '[', ']', ',', ';', ':', '.', '&', '^', '#', '!'];

const TIME_UNITS = { D: 86400000, H: 3600000, M: 60000, S: 1000, MS: 1 };

const isDigit = (c) => c >= '0' && c <= '9';
const isLetter = (c) => /[\p{L}_]/u.test(c);
const isWord = (c) => c !== undefined && /[\p{L}\p{N}_]/u.test(c);

export function tokenize(source, diags) {
  const tokens = [];
  let i = 0;
  const n = source.length;
  const push = (type, start, extra = {}) => {
    const text = source.slice(start, i);
    tokens.push({ type, text, upper: text.toUpperCase(), start, end: i, ...extra });
  };
  const bad = (code, message, start, hint) => diags.error(code, message, { start, end: i }, hint);

  while (i < n) {
    const c = source[i];
    const start = i;
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && source[i + 1] === '/') { while (i < n && source[i] !== '\n') i++; continue; }
    if ((c === '(' || c === '/') && source[i + 1] === '*') {
      const close = c === '(' ? '*)' : '*/';
      const open = c + '*';
      let depth = 0;
      while (i < n) {
        if (source.startsWith(open, i)) { depth++; i += 2; }
        else if (source.startsWith(close, i)) { depth--; i += 2; if (depth === 0) break; }
        else i++;
      }
      if (depth > 0) { i = start + 2; bad('E-COMMENT', 'this comment is never closed', start, `add ${close} where the comment should end`); i = n; }
      continue;
    }
    if (c === '{') { // pragma, ignored
      while (i < n && source[i] !== '}') i++;
      if (i >= n) bad('E-COMMENT', 'this { comment is never closed', start, 'add } where the comment should end');
      i++;
      continue;
    }
    if (c === '\'' || c === '"') {
      i++;
      while (i < n && source[i] !== c && source[i] !== '\n') i += source[i] === '$' ? 2 : 1;
      if (source[i] === c) i++;
      else bad('E-STRING', 'this string is never closed', start);
      push('string', start);
      continue;
    }
    if (c === '%') {
      // %X3 after a dot is the long form of bit access, as in status.%X3.
      const part = /^%X(\d+)/i.exec(source.slice(i));
      if (part) { i += part[0].length; push('bitref', start, { value: Number(part[1]) }); continue; }
      const m = /^%([IQM])([XBWDL]?)(\d+)(?:\.(\d+))?/i.exec(source.slice(i));
      if (!m) { i++; bad('E-ADDRESS', "a direct address looks like %IX0.0, %QW1 or %MD2", start); continue; }
      i += m[0].length;
      const [, area, size, a, b] = m;
      push('direct', start, { value: { area: area.toUpperCase(), size: (size || 'X').toUpperCase(), index: Number(a), bit: b === undefined ? null : Number(b) } });
      continue;
    }
    if (isDigit(c)) { number(start); continue; }
    if (isLetter(c)) {
      while (isWord(source[i])) i++;
      const word = source.slice(start, i).toUpperCase();
      if (source[i] === '#') { typedLiteral(start, word); continue; }
      push('word', start);
      continue;
    }
    const op = OPERATORS.find((o) => source.startsWith(o, i));
    if (op) { i += op.length; push('op', start); continue; }
    i++;
    bad('E-CHAR', `unexpected character '${c}'`, start);
  }
  tokens.push({ type: 'eof', text: '', upper: '', start: n, end: n });
  return tokens;

  function digits(set) { while (i < n && (set.test(source[i]))) i++; }

  function number(start) {
    digits(/[0-9_]/);
    if (source[i] === '#') { based(start, start); return; }
    let real = false;
    if (source[i] === '.' && isDigit(source[i + 1] ?? '')) { real = true; i++; digits(/[0-9_]/); }
    const exp = /^[eE][+-]?\d+/.exec(source.slice(i));
    if (exp) { real = true; i += exp[0].length; }
    const text = source.slice(start, i).replace(/_/g, '');
    if (isWord(source[i])) {
      while (isWord(source[i])) i++;
      bad('E-NUMBER', `'${source.slice(start, i)}' is not a number or a name`, start, 'names must start with a letter');
    }
    if (real) push('real', start, { value: Number(text) });
    else push('int', start, { value: BigInt(isWord(source[i - 1]) && !/^\d+$/.test(text) ? 0 : text) });
  }

  // 16#FF, 2#1010, 8#17; `from` is where the whole literal (with any type) began.
  function based(start, from, typeName) {
    const base = Number(source.slice(start, i).replace(/_/g, ''));
    i++; // '#'
    const first = i;
    digits(/[0-9A-Za-z_]/);
    const body = source.slice(first, i).replace(/_/g, '').toUpperCase();
    const allowed = { 2: /^[01]+$/, 8: /^[0-7]+$/, 16: /^[0-9A-F]+$/ }[base];
    let value = 0n;
    if (!allowed || !allowed.test(body)) bad('E-NUMBER', `'${source.slice(start, i)}' is not a valid number`, start, 'the bases are 2#, 8# and 16#');
    else for (const ch of body) value = value * BigInt(base) + BigInt(parseInt(ch, 16));
    push('int', from, typeName ? { value, typeName } : { value });
  }

  function typedLiteral(start, word) {
    i++; // '#'
    if (word === 'T' || word === 'TIME' || word === 'LTIME') return timeLiteral(start);
    const sign = source[i] === '-' || source[i] === '+' ? source[i++] : '';
    if (isDigit(source[i] ?? '')) {
      const first = i;
      digits(/[0-9_]/);
      if (source[i] === '#') {
        based(first, start, word);
        if (sign === '-') tokens[tokens.length - 1].value = -tokens[tokens.length - 1].value;
        return;
      }
      let real = false;
      if (source[i] === '.' && isDigit(source[i + 1] ?? '')) { real = true; i++; digits(/[0-9_]/); }
      const exp = /^[eE][+-]?\d+/.exec(source.slice(i));
      if (exp) { real = true; i += exp[0].length; }
      const text = source.slice(first, i).replace(/_/g, '');
      if (real) push('real', start, { value: (sign === '-' ? -1 : 1) * Number(text), typeName: word });
      else push('int', start, { value: (sign === '-' ? -1n : 1n) * BigInt(text), typeName: word });
      return;
    }
    // EnumType#Value or BOOL#TRUE
    const first = i;
    while (isWord(source[i])) i++;
    push('qualified', start, { typeName: source.slice(start, start + word.length), member: source.slice(first, i) });
  }

  function timeLiteral(start) {
    const m = /^-?(?:\d+(?:_\d+)*(?:\.\d+)?(?:ms|d|h|m|s)_?)+/i.exec(source.slice(i));
    if (!m || isWord(source[i + m[0].length])) {
      while (isWord(source[i]) || source[i] === '.') i++;
      bad('E-TIME', `'${source.slice(start, i)}' is not a valid time`, start, 'write it like T#1h30m, T#2s500ms or T#1.5s');
      push('time', start, { value: 0n });
      return;
    }
    i += m[0].length;
    let total = 0;
    for (const [, num, unit] of m[0].matchAll(/(\d+(?:_\d+)*(?:\.\d+)?)(ms|d|h|m|s)/gi)) total += Number(num.replace(/_/g, '')) * TIME_UNITS[unit.toUpperCase()];
    push('time', start, { value: BigInt(Math.round(m[0].startsWith('-') ? -total : total)) });
  }
}
