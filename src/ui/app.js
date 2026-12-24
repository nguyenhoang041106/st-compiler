// Connects the page to a Session: buttons in, pictures and values out.

import { analyse } from '../compiler/index.js';
import { EXAMPLES } from '../machines/index.js';
import { Session } from './session.js';
import { createEditor } from './editor.js';
import { createTerminals } from './terminals.js';
import { createWatch } from './watch.js';
import { VIEWS } from './views/index.js';
import { HELP } from './help.js';
import { shiftBreakpoints } from './breakpoints.js';
import { h, text } from './dom.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(key) { try { return localStorage.getItem(`stbench:${key}`); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(`stbench:${key}`, value); } catch { /* private window */ } },
  remove(key) { try { localStorage.removeItem(`stbench:${key}`); } catch { /* private window */ } },
};

const session = new Session();
const editor = createEditor($('editor'), { onChange: edited, onBreakpoint: toggleBreakpoint });
const terminals = createTerminals($('terminals'), session, () => refresh(true));
const watch = createWatch($('watch'), session, () => refresh(true));

let example = null;          // the one chosen in the picker
let original = '';           // its text as shipped
let loaded = null;           // the source the running program was built from
let breakpoints = new Set();
let lastText = '';           // to see which lines an edit moved
let view = null;             // the drawing's update function
let checkTimer = 0;
let hasErrors = false;       // in the text as it now stands
let loading = 0;

const dirty = () => editor.value !== loaded;
const narrow = () => matchMedia('(max-width: 960px)').matches;

// ------------------------------------------------------------------ programs

async function choose(id) {
  const ticket = ++loading;
  const chosen = EXAMPLES.find((e) => e.id === id) ?? EXAMPLES[0];
  const response = await fetch(`src/examples/${chosen.id}.st`);
  const shipped = await response.text();
  if (ticket !== loading) return;    // another example was picked meanwhile
  example = chosen;
  original = shipped;
  store.set('example', example.id);
  $('example').value = example.id;
  $('title').textContent = example.title;
  $('summary').textContent = example.machine ? `${example.summary} ${example.machine.hint}` : example.summary;
  $('machine').hidden = !example.machine;

  breakpoints = new Set();
  editor.value = store.get(`source:${example.id}`) ?? original;
  lastText = editor.value;
  editor.setBreakpoints(breakpoints);
  session.lines = [];
  session.pause();
  session.plc = null;
  session.debug = null;
  session.state = 'empty';
  loaded = null;
  view = null;
  watch.reset();
  terminals.build();
  $('drawing').replaceChildren();
  $('machine-controls').replaceChildren();
  $('stats').textContent = '';
  $('violations').replaceChildren();
  $('wat').querySelector('pre').textContent = '';
  check();
  await build();
}

// Compiles what is in the editor and starts it afresh. False if it has errors.
async function build() {
  const source = editor.value;
  session.lines = [...breakpoints];
  const result = await session.load(example, source);
  showProblems(result.diagnostics);
  if (!result.ok) {
    if (document.body.dataset.view !== 'code') showView('code');
    refresh(true);
    return false;
  }
  loaded = source;
  breakpoints = new Set(session.lines);
  editor.setBreakpoints(breakpoints);
  watch.reset();
  terminals.build();
  buildMachine();
  $('size').textContent = `${result.wasm.length.toLocaleString('en')} bytes of WebAssembly`;
  $('wat').querySelector('pre').textContent = $('wat').hidden ? '' : result.wat();
  refresh(true);
  return true;
}

function edited(source) {
  breakpoints = new Set(shiftBreakpoints(lastText, source, [...breakpoints]));
  lastText = source;
  editor.setBreakpoints(breakpoints);
  store.set(`source:${example.id}`, source);
  clearTimeout(checkTimer);
  checkTimer = setTimeout(check, 300);
  refresh(true);
}

function check() {
  showProblems(analyse(editor.value).diagnostics);
  refresh(true);
}

function showProblems(list) {
  hasErrors = list.some((d) => d.severity !== 'warning');
  editor.setMarks(list);
  $('problems').replaceChildren(...list.map((d) => h('li', {}, h('button', {
    type: 'button',
    class: d.severity === 'warning' ? 'warn' : 'error',
    onclick: () => editor.goTo(d.start),
  },
    h('span', { class: 'where' }, `Line ${d.line}, column ${d.col}`),
    d.message,
    d.hint ? h('span', { class: 'hint' }, d.hint) : null))));
  editor.keepCursorVisible();   // the list takes room from the editor
}

function toggleBreakpoint(line) {
  if (!breakpoints.delete(line)) breakpoints.add(line);
  if (session.plc) {
    // A program built before the last edit counts lines as they were then.
    if (dirty()) session.setBreakpoints(shiftBreakpoints(editor.value, loaded, [...breakpoints]));
    else breakpoints = new Set(session.setBreakpoints([...breakpoints]));
  }
  editor.setBreakpoints(breakpoints);
}

// ------------------------------------------------------------------ running

async function run() {
  if (session.state === 'running') session.pause();
  else {
    if ((!session.plc || dirty() || session.state === 'fault') && !(await build())) return;
    session.run();
    if (narrow() && session.state === 'running' && example.machine) showView('machine');
  }
  refresh(true);
}

async function step(how) {
  // Once execution has started, stepping follows the program that is running,
  // even if the text has since been edited.
  if ((!session.plc || (dirty() && session.state === 'ready')) && !(await build())) return;
  session[how]();
  // On a phone, stepping through statements is only useful with the code in view.
  if (narrow() && how !== 'stepScan' && session.state === 'paused' && document.body.dataset.view === 'machine') showView('code');
  refresh(true);
}

async function reset() {
  if (!session.plc || dirty()) await build();
  else session.reset();
  view = null;
  buildMachine();
  watch.reset();
  refresh(true);
}

// ------------------------------------------------------------------ showing

function buildMachine() {
  const definition = example.machine;
  view = definition ? VIEWS[definition.id]($('drawing')) : null;
  $('machine-controls').replaceChildren(...(definition?.controls ?? []).map((c) => {
    if (c.type === 'button') {
      return h('button', { type: 'button', 'data-control': c.id, onclick: () => { session.machine.press(c.id); refresh(true); } }, c.label);
    }
    if (c.type === 'toggle') {
      const input = h('input', { type: 'checkbox', 'data-control': c.id, onchange: () => { session.machine.set(c.id, input.checked); } });
      input.checked = session.machine.values[c.id] === true;
      return h('label', {}, input, c.label);
    }
    const output = h('output', {}, String(session.machine.values[c.id]));
    const input = h('input', { type: 'range', 'data-control': c.id, min: c.min, max: c.max, step: c.step, oninput: () => {
      session.machine.set(c.id, Number(input.value));
      output.textContent = input.value;
    } });
    input.value = session.machine.values[c.id];
    return h('label', {}, c.label, input, output);
  }));
}

function describeState() {
  const { state, plc, where } = session;
  const clock = plc ? `${plc.scans} scans, ${(plc.time / 1000).toFixed(2)} s` : '';
  const changed = !plc || !dirty() ? '' : hasErrors ? ' The code has errors; this is still the last program that built.' : ' The code has changed since it was built.';
  if (!plc) return 'Fix the errors to run.';
  if (state === 'fault') return `Stopped by a fault: ${session.fault.message}. Press Reset.`;
  if (state === 'paused') {
    const inside = where.stack.length > 1 ? `, in ${where.pou}` : '';
    return `Paused before line ${where.line}${inside}. Scan ${plc.scans + 1}, ${(plc.time / 1000).toFixed(2)} s.${changed}`;
  }
  if (state === 'running') return `Running. ${clock}.${changed}`;
  if (state === 'ready') return `Ready.${changed}`;
  return `Stopped between scans. ${clock}.${changed}`;
}

let slowDue = 0;
let shownStatus = '';

function refresh(all = false) {
  const now = performance.now();
  const status = describeState();
  $('status').dataset.state = session.state;
  // Screen readers announce changes, so hold the counter still while it races.
  if (all || now >= slowDue || session.state !== 'running') {
    if (status !== shownStatus) { shownStatus = status; $('status').textContent = status; }
  }
  const running = session.state === 'running';
  const runLabel = running ? 'Pause' : session.state === 'paused' && !dirty() ? 'Continue' : session.plc && dirty() && session.state !== 'ready' ? 'Run changes' : 'Run';
  text($('run'), runLabel);
  for (const id of ['scan', 'into', 'over', 'out']) $(id).disabled = session.state === 'fault';
  editor.setCurrentLine(session.state === 'paused' && !dirty() ? session.where.line : session.state === 'fault' && !dirty() ? session.fault.line ?? null : null);

  if (session.plc && session.machine && view) view(session.machine);

  if (!all && now < slowDue) return;
  slowDue = now + 100;
  if (!session.plc) return;
  terminals.update();
  if (!$('watch').hidden) watch.update();
  const machine = session.machine;
  if (machine) {
    const stats = Object.entries(machine.stats).map(([k, v]) => `${k}: ${v}`);
    const holder = $('stats');
    while (holder.children.length > stats.length) holder.lastChild.remove();
    stats.forEach((line, i) => text(holder.children[i] ?? holder.appendChild(h('span')), line));
    const latest = machine.violations.slice(-4).map((v) => `At ${(v.time / 1000).toFixed(1)} s, ${v.text}.`);
    const list = $('violations');
    while (list.children.length > latest.length) list.lastChild.remove();
    latest.forEach((line, i) => text(list.children[i] ?? list.appendChild(h('li')), line));
  }
}

let previous = null;
function frame(time) {
  const elapsed = previous === null ? 0 : time - previous;
  previous = time;
  if (session.state === 'running') {
    session.tick(Math.min(elapsed, 250) * Number($('speed').value));
    if (session.state === 'paused' && narrow()) showView('code');   // a breakpoint was reached
    refresh(session.state !== 'running');
  }
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ controls

function showView(name) {
  document.body.dataset.view = name;
  for (const button of document.querySelectorAll('.views button')) button.setAttribute('aria-current', button.dataset.view === name);
}

function showTab(id) {
  for (const tab of document.querySelectorAll('[role="tab"]')) {
    const on = tab.id === id;
    tab.setAttribute('aria-selected', on);
    $(tab.getAttribute('aria-controls')).hidden = !on;
  }
  if (id === 'tab-wat' && session.plc) $('wat').querySelector('pre').textContent = session.compiled.wat();
  refresh(true);
}

// The editor fills what the toolbar leaves.
new ResizeObserver(() => document.documentElement.style.setProperty('--bar', `${document.querySelector('.bar').offsetHeight}px`))
  .observe(document.querySelector('.bar'));
$('example').append(...EXAMPLES.map((e) => h('option', { value: e.id }, e.title)));
$('example').addEventListener('change', () => choose($('example').value));
$('run').addEventListener('click', run);
$('scan').addEventListener('click', () => step('stepScan'));
$('into').addEventListener('click', () => step('stepInto'));
$('over').addEventListener('click', () => step('stepOver'));
$('out').addEventListener('click', () => step('stepOut'));
$('reset').addEventListener('click', reset);
$('restore').addEventListener('click', () => {
  if (editor.value !== original && !confirm('Replace your program with the example? Your changes will be lost.')) return;
  store.remove(`source:${example.id}`);
  choose(example.id);
});
function saveFile(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$('download').addEventListener('click', () => {
  if (session.plc) saveFile(`${example.id}.wasm`, session.compiled.wasm, 'application/wasm');
});
$('save').addEventListener('click', () => saveFile(`${example.id}.st`, editor.value, 'text/plain'));
$('open').addEventListener('click', () => $('open-file').click());
// An opened program takes the place of the current example's text and drives its machine.
$('open-file').addEventListener('change', async () => {
  const [file] = $('open-file').files;
  if (!file) return;
  const source = (await file.text()).replace(/\r\n?/g, '\n');
  $('open-file').value = '';          // so that the same file can be opened again
  breakpoints = new Set();
  lastText = source;
  editor.value = source;
  edited(source);
});
for (const button of document.querySelectorAll('.views button')) button.addEventListener('click', () => showView(button.dataset.view));
for (const tab of document.querySelectorAll('[role="tab"]')) tab.addEventListener('click', () => showTab(tab.id));
$('help').innerHTML = HELP;

addEventListener('keydown', (e) => {
  const action = e.key === 'F8' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) ? run
    : e.key === 'F9' ? () => editor.toggleAtCursor()
      : e.key === 'F10' ? () => step('stepOver')
        : e.key === 'F11' ? () => step(e.shiftKey ? 'stepOut' : 'stepInto')
          : null;
  if (!action) return;
  e.preventDefault();
  action();
});

await choose(store.get('example') ?? EXAMPLES[0].id);
requestAnimationFrame(frame);
