// Colours ST source for the editor. It is a separate, forgiving scanner: it has
// to keep comments, and it must not fail on half-typed code.

const KEYWORDS = new Set(('PROGRAM END_PROGRAM FUNCTION END_FUNCTION FUNCTION_BLOCK END_FUNCTION_BLOCK VAR VAR_INPUT VAR_OUTPUT VAR_IN_OUT VAR_TEMP VAR_GLOBAL VAR_EXTERNAL END_VAR CONSTANT ' +
  'TYPE END_TYPE STRUCT END_STRUCT ARRAY OF IF THEN ELSIF ELSE END_IF CASE END_CASE FOR TO BY DO END_FOR WHILE END_WHILE REPEAT UNTIL END_REPEAT EXIT CONTINUE RETURN ' +
  'AND OR XOR NOT MOD AND_THEN OR_ELSE TRUE FALSE AT CONFIGURATION END_CONFIGURATION RESOURCE END_RESOURCE TASK ON WITH').split(' '));
const TYPES = new Set(('BOOL SINT INT DINT LINT USINT UINT UDINT ULINT BYTE WORD DWORD LWORD REAL LREAL TIME TON TOF TP R_TRIG F_TRIG SR RS CTU CTD CTUD').split(' '));

const PATTERN = /(\(\*[\s\S]*?(?:\*\)|$)|\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|\{[^}\n]*\}?)|('[^'\n]*'?|"[^"\n]*"?)|(%[A-Za-z]*[0-9]+(?:\.[0-9]+)?)|((?:T|TIME)#[-0-9A-Za-z_.]+|(?:[A-Za-z_]\w*#)?(?:(?:2|8|16)#[0-9A-Fa-f_]+|\b\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?))|([A-Za-z_]\w*)/g;

// Returns [{ start, end, kind }] for the parts that get a colour.
export function colours(source) {
  const out = [];
  for (const m of source.matchAll(PATTERN)) {
    let kind = null;
    if (m[1]) kind = 'comment';
    else if (m[2]) kind = 'string';
    else if (m[3]) kind = 'address';
    else if (m[4]) kind = 'number';
    else {
      const word = m[5].toUpperCase();
      if (KEYWORDS.has(word)) kind = 'keyword';
      else if (TYPES.has(word)) kind = 'type';
    }
    if (kind) out.push({ start: m.index, end: m.index + m[0].length, kind });
  }
  return out;
}

const escape = (s) => s.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));

// HTML for the layer behind the textarea. `marks` are diagnostics with start and
// end offsets; their text is wrapped so it can be underlined.
export function render(source, marks = []) {
  const spans = colours(source);
  const cuts = new Set([0, source.length]);
  const ranges = marks.map((d) => {
    let start = Math.min(d.start, source.length), end = Math.min(Math.max(d.end, d.start + 1), source.length);
    // A mark at the very end, or on a line break, still needs a visible place.
    if (start >= end || source.slice(start, end) === '\n') { start = Math.max(0, start - 1); end = start + 1; }
    return { start, end, kind: d.severity === 'warning' ? 'warn' : 'error' };
  });
  for (const s of [...spans, ...ranges]) { cuts.add(s.start); cuts.add(s.end); }
  const points = [...cuts].filter((p) => p >= 0 && p <= source.length).sort((a, b) => a - b);
  let html = '', next = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const from = points[i], to = points[i + 1];
    while (next < spans.length && spans[next].end <= from) next++;
    const classes = [];
    if (next < spans.length && spans[next].start <= from) classes.push(spans[next].kind);
    for (const r of ranges) if (r.start <= from && r.end >= to) classes.push(r.kind);
    const text = escape(source.slice(from, to));
    html += classes.length ? `<span class="${classes.join(' ')}">${text}</span>` : text;
  }
  return html;
}
