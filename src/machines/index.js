import sorter from './sorter.js';
import traffic from './traffic.js';
import tank from './tank.js';
import lift from './lift.js';
import cylinders from './cylinders.js';

export const MACHINES = [sorter, traffic, tank, lift, cylinders];

// The examples in the order the picker shows them. `machine` is null for the tour.
export const EXAMPLES = [
  ...MACHINES.map((m) => ({ id: m.id, title: m.title, summary: m.summary, machine: m })),
  { id: 'tour', title: 'Language tour', summary: 'Types, functions and blocks to step through, with no machine.', machine: null },
];
