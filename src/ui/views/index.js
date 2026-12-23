// Line drawings of the machines. Each view draws the fixed parts once and then
// moves only what changes. They read the machine's state and never alter it.

import sorter from './sorter.js';
import traffic from './traffic.js';
import tank from './tank.js';
import lift from './lift.js';
import cylinders from './cylinders.js';

export const VIEWS = { sorter, traffic, tank, lift, cylinders };
