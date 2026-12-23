// A small code editor: a transparent textarea over a coloured copy of its text.
// Typing, selection, undo and phone keyboards are the browser's own.

import { render } from './highlight.js';

export function createEditor(root, { onChange, onBreakpoint }) {
  root.innerHTML = `
    <div class="gutter"></div>
    <div class="editor-scroll">
      <div class="code">
        <div class="current-line" hidden></div>
        <pre aria-hidden="true"></pre>
        <textarea spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off"
          aria-label="Structured Text program"></textarea>
      </div>
    </div>`;
  const scroll = root.querySelector('.editor-scroll');
  const gutter = root.querySelector('.gutter');
  const pre = root.querySelector('pre');
  const area = root.querySelector('textarea');
  const current = root.querySelector('.current-line');
  let marks = [], breakpoints = new Set(), currentLine = null, escaped = false;

  // The line numbers follow the text up and down.
  scroll.addEventListener('scroll', () => { gutter.scrollTop = scroll.scrollTop; });

  const lineHeight = () => parseFloat(getComputedStyle(pre).lineHeight);

  function paint() {
    pre.innerHTML = render(area.value, marks) + '\n ';
    const count = area.value.split('\n').length;
    while (gutter.children.length > count) gutter.lastChild.remove();
    while (gutter.children.length < count) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = gutter.children.length + 1;
      gutter.append(button);
    }
    paintGutter();
    gutter.scrollTop = scroll.scrollTop;
  }

  function paintGutter() {
    const bad = new Map();
    for (const d of marks) if (d.severity !== 'warning' || !bad.has(d.line)) bad.set(d.line, d.severity === 'warning' ? 'warn' : 'error');
    [...gutter.children].forEach((button, i) => {
      const line = i + 1;
      button.className = [breakpoints.has(line) ? 'breakpoint' : '', bad.get(line) ?? '', line === currentLine ? 'current' : ''].join(' ').trim();
      button.setAttribute('aria-pressed', breakpoints.has(line));
      button.setAttribute('aria-label', `Breakpoint on line ${line}`);
    });
  }

  // The textarea never scrolls by itself, so keeping the cursor on screen is
  // our job: browsers do not reliably scroll the box around it.
  function revealCaret() {
    const before = area.value.slice(0, area.selectionDirection === 'backward' ? area.selectionStart : area.selectionEnd);
    const row = before.split('\n').length - 1;
    const height = lineHeight();
    const top = parseFloat(getComputedStyle(pre).paddingTop) + row * height;
    if (top < scroll.scrollTop) scroll.scrollTop = Math.max(0, top - height);
    else if (top + height > scroll.scrollTop + scroll.clientHeight) scroll.scrollTop = top + 2 * height - scroll.clientHeight;
    const x = (before.length - before.lastIndexOf('\n') - 1) * charWidth() + parseFloat(getComputedStyle(pre).paddingLeft);
    if (x < scroll.scrollLeft + 20) scroll.scrollLeft = Math.max(0, x - 40);
    else if (x > scroll.scrollLeft + scroll.clientWidth - 20) scroll.scrollLeft = x - scroll.clientWidth + 60;
  }

  function charWidth() {
    const pen = document.createElement('canvas').getContext('2d');
    const style = getComputedStyle(pre);
    pen.font = `${style.fontSize} ${style.fontFamily}`;
    return pen.measureText('0').width;
  }

  function insert(text) {
    // execCommand keeps the browser's undo history, which setRangeText loses.
    if (!document.execCommand('insertText', false, text)) {
      area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end');
      area.dispatchEvent(new Event('input'));
    }
  }

  area.addEventListener('input', () => { marks = []; paint(); revealCaret(); onChange(area.value); });
  area.addEventListener('keyup', (e) => { if (/^(Arrow|Home|End|Page)/.test(e.key)) revealCaret(); });
  area.addEventListener('scroll', () => { area.scrollTop = 0; area.scrollLeft = 0; });
  area.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { escaped = true; return; }   // then Tab leaves the editor
    if (e.key === 'Tab' && !escaped && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const before = area.value.slice(0, area.selectionStart);
      const column = before.length - before.lastIndexOf('\n') - 1;
      if (!e.shiftKey) insert(' '.repeat(4 - (column % 4)));
    } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.isComposing) {
      e.preventDefault();
      const before = area.value.slice(0, area.selectionStart);
      const indent = /^[ \t]*/.exec(before.slice(before.lastIndexOf('\n') + 1))[0];
      insert(`\n${indent}`);
    }
    if (e.key !== 'Shift') escaped = false;
  });
  gutter.addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (button) onBreakpoint([...gutter.children].indexOf(button) + 1);
  });

  return {
    get value() { return area.value; },
    set value(text) {
      area.value = text;
      marks = [];
      currentLine = null;
      current.hidden = true;
      paint();
      scroll.scrollTo(0, 0);
    },
    setMarks(list) { marks = list; paint(); },
    setBreakpoints(lines) { breakpoints = new Set(lines); paintGutter(); },
    // Highlights the statement about to run and brings it into view.
    setCurrentLine(line) {
      if (line === currentLine) return;
      currentLine = line;
      current.hidden = line === null;
      if (line !== null) {
        const top = (line - 1) * lineHeight() + parseFloat(getComputedStyle(pre).paddingTop);
        current.style.top = `${top}px`;
        current.style.height = `${lineHeight()}px`;
        if (top < scroll.scrollTop + 30 || top > scroll.scrollTop + scroll.clientHeight - 50) {
          scroll.scrollTo({ top: Math.max(0, top - scroll.clientHeight / 3) });
        }
      }
      paintGutter();
    },
    // Puts the cursor where a diagnostic points.
    goTo(offset) {
      area.focus({ preventScroll: true });
      area.setSelectionRange(offset, offset);
      const line = area.value.slice(0, offset).split('\n').length;
      scroll.scrollTo({ top: Math.max(0, (line - 1) * lineHeight() - scroll.clientHeight / 3) });
      area.scrollIntoView({ block: 'nearest' });
    },
    // Call after anything that changes the editor's height while typing.
    keepCursorVisible() { if (document.activeElement === area) revealCaret(); },
    toggleAtCursor() { onBreakpoint(area.value.slice(0, area.selectionStart).split('\n').length); },
  };
}
