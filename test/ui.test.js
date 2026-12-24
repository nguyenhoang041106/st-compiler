// The parts of the interface that need no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { shiftBreakpoints } from '../src/ui/breakpoints.js';
import { colours, render } from '../src/ui/highlight.js';
import { formatValue, parseValue, formatTime } from '../src/ui/watch.js';

const lines = (...l) => l.join('\n');

test('breakpoints follow their statements when lines are added or removed above', () => {
  const before = lines('a;', 'b;', 'c;', 'd;');
  assert.deepEqual(shiftBreakpoints(before, lines('new;', 'a;', 'b;', 'c;', 'd;'), [1, 3]), [2, 4]);
  assert.deepEqual(shiftBreakpoints(before, lines('a;', 'b;', 'new;', 'new;', 'c;', 'd;'), [2, 3]), [2, 5]);
  assert.deepEqual(shiftBreakpoints(before, lines('a;', 'd;'), [1, 3, 4]), [1, 2]);
  assert.deepEqual(shiftBreakpoints(before, lines('a;', 'b;', 'c; (* note *)', 'd;'), [3]), [3]);
  assert.deepEqual(shiftBreakpoints(before, lines('a;', '', 'b;', 'c;', 'd;'), [2]), [3]);
});

test('highlighting marks keywords, comments, addresses and literals', () => {
  const kinds = (src) => colours(src).map((c) => `${c.kind}:${src.slice(c.start, c.end)}`);
  assert.deepEqual(kinds('IF %IX0.0 THEN t := T#1s; (* IF *) // 5'), ['keyword:IF', 'address:%IX0.0', 'keyword:THEN', 'number:T#1s', 'comment:(* IF *)', 'comment:// 5']);
  assert.deepEqual(kinds('x1 := 16#FF + 2.5e3;'), ['number:16#FF', 'number:2.5e3']);
});

test('highlighting keeps every character and escapes HTML', () => {
  const source = 'a := b < c AND d > e; (* & *) (* open';
  const plain = render(source, [{ start: 0, end: 1, severity: 'error' }, { start: source.length, end: source.length + 1, severity: 'warning' }])
    .replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  assert.equal(plain, source);
});

const type = (name) => ({ k: 'elem', name });

test('values are shown as ST writes them', () => {
  assert.equal(formatValue(true, type('BOOL')), 'TRUE');
  assert.equal(formatValue(2, type('REAL')), '2.0');
  assert.equal(formatValue(Math.fround(0.1), type('REAL')), '0.1');
  assert.equal(formatValue(255, type('WORD')), '16#FF');
  assert.equal(formatTime(3723004), 'T#1h2m3s4ms');
  assert.equal(formatTime(-1500), 'T#-1s500ms');
});

test('typed values are checked against the type', () => {
  assert.equal(parseValue('true', type('BOOL')), true);
  assert.equal(parseValue('16#FF', type('BYTE')), 255);
  assert.equal(parseValue('-128', type('SINT')), -128);
  assert.equal(parseValue('9223372036854775807', type('LINT')), 9223372036854775807n);
  assert.equal(parseValue('T#1m30s', type('TIME')), 90000);
  assert.equal(parseValue('2s', type('TIME')), 2000);
  assert.equal(parseValue('-1.5', type('REAL')), -1.5);
  assert.equal(parseValue('amber', { k: 'enum', values: [{ name: 'Amber', value: 1 }] }), 'Amber');
  for (const [text, t] of [['256', 'BYTE'], ['1.5', 'INT'], ['', 'DINT'], ['yes', 'BOOL'], ['T#', 'TIME'], ['two', 'REAL']]) {
    assert.throws(() => parseValue(text, type(t)), Error, `${text} as ${t}`);
  }
});

test('a time typed into the watch table may be negative, as it is shown', () => {
  assert.equal(parseValue('T#-5s', { k: 'elem', name: 'TIME' }), -5000);
  assert.equal(parseValue(formatTime(-1500), { k: 'elem', name: 'TIME' }), -1500);
});
