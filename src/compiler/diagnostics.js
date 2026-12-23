// Diagnostics: what is wrong, where, and what to do about it.

export class Diagnostics {
  constructor(source) {
    this.source = source;
    this.list = [];
    this.lineStarts = [0];
    for (let i = 0; i < source.length; i++) if (source[i] === '\n') this.lineStarts.push(i + 1);
    this.seen = new Set();
  }

  position(offset) {
    let lo = 0, hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lineStarts[mid] <= offset) lo = mid; else hi = mid - 1;
    }
    return { line: lo + 1, col: offset - this.lineStarts[lo] + 1 };
  }

  add(severity, code, message, node, hint) {
    const start = node?.start ?? 0;
    const end = Math.max(node?.end ?? start + 1, start + 1);
    const key = `${code}:${start}:${message}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.list.push({ severity, code, message, hint, start, end, ...this.position(start) });
  }

  error(code, message, node, hint) { this.add('error', code, message, node, hint); }
  warn(code, message, node, hint) { this.add('warning', code, message, node, hint); }
  get failed() { return this.list.some((d) => d.severity === 'error'); }
  sorted() { return [...this.list].sort((a, b) => a.start - b.start); }
}

export function formatDiagnostic(source, d) {
  const lines = source.split('\n');
  const text = (lines[d.line - 1] ?? '').replace(/\r$/, '').replace(/\t/g, ' ');
  const gutter = String(d.line);
  const width = Math.max(1, Math.min(d.end - d.start, text.length - d.col + 1));
  const out = [
    `${d.severity} ${d.code} at line ${d.line}, column ${d.col}: ${d.message}`,
    `  ${gutter} | ${text}`,
    `  ${' '.repeat(gutter.length)} | ${' '.repeat(d.col - 1)}${'^'.repeat(width)}`,
  ];
  if (d.hint) out.push(`  hint: ${d.hint}`);
  return out.join('\n');
}

// Closest name by edit distance, for "did you mean".
export function closest(name, candidates) {
  let best = null, bestScore = Infinity;
  const a = name.toUpperCase();
  for (const c of candidates) {
    const d = distance(a, c.toUpperCase());
    if (d < bestScore) { bestScore = d; best = c; }
  }
  return bestScore <= Math.max(1, Math.floor(name.length / 3)) ? best : null;
}

// Damerau-Levenshtein (a swap of neighbours counts as one edit).
function distance(a, b) {
  const rows = a.length + 1, cols = b.length + 1;
  const d = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[rows - 1][cols - 1];
}
