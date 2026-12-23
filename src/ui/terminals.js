// The wiring between program and machine, drawn as two terminal strips. Each
// terminal shows the address, what the program calls it, and its state. Clicking
// an on/off terminal forces it on, then off, then lets go.

import { h, text, attr } from './dom.js';

export function createTerminals(root, session, changed) {
  let entries = [];

  function cycle(entry) {
    const forced = session.plc.forced(entry.address);
    if (forced === undefined) session.force(entry.address, true);
    else if (forced === true) session.force(entry.address, false);
    else session.unforce(entry.address);
    changed();
  }

  function build() {
    entries = [];
    root.replaceChildren();
    const io = session.example?.machine?.io;
    if (!io) return;
    for (const [area, title] of [['I', 'Inputs, from the machine'], ['Q', 'Outputs, to the machine']]) {
      const strip = h('div', { class: 'strip' });
      for (const point of io.filter((p) => p.address[1] === area)) {
        const bit = point.address[2] === 'X';
        const name = session.nameAt(point.address);
        const value = h('span', { class: bit ? 'led' : 'reading' });
        const node = h(bit ? 'button' : 'div', { class: 'terminal', title: `${point.label}${bit ? '. Click to force.' : ''}`, type: bit ? 'button' : null },
          h('span', { class: 'address' }, point.address),
          value,
          h('span', { class: `name${name ? '' : ' unused'}` }, name ?? 'not wired'),
          h('span', { class: 'meaning' }, point.label));
        const entry = { address: point.address, node, value, bit };
        if (bit) node.addEventListener('click', () => cycle(entry));
        entries.push(entry);
        strip.append(node);
      }
      root.append(h('h3', {}, title), strip);
    }
  }

  function update() {
    for (const entry of entries) {
      const v = session.plc.readDirect(entry.address);
      if (entry.bit) {
        attr(entry.node, 'data-on', v ? 'true' : 'false');
        attr(entry.node, 'aria-label', `${entry.address} ${v ? 'on' : 'off'}`);
      } else {
        text(entry.value, v);
      }
      attr(entry.node, 'data-forced', session.plc.forced(entry.address) === undefined ? 'false' : 'true');
    }
  }

  return { build, update };
}
