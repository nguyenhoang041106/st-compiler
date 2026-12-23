// Two pneumatic cylinders: A clamps a part, B stamps it. Each has a 5/2 valve
// with two solenoids, which stays where it was last switched, and a reed
// switch at each end. The cycle to produce is A+ B+ B- A-.
import { Machine } from './base.js';

export const STROKE = { A: 0.6, B: 0.4 };
export const SEQUENCE = ['A+', 'B+', 'B-', 'A-'];

export class Cylinders extends Machine {
  constructor(seed) {
    super(seed);
    this.rod = { A: 0, B: 0 };      // 0 in, 1 out
    this.valve = { A: -1, B: -1 };  // which way the air is pushing
    this.next = 0;                  // index into SEQUENCE
    this.values = { auto: false };
    this.stats = { 'parts stamped': 0, 'wrong moves': 0 };
  }

  inputs() {
    return {
      '%IX0.0': this.rod.A <= 0.02, '%IX0.1': this.rod.A >= 0.98,
      '%IX0.2': this.rod.B <= 0.02, '%IX0.3': this.rod.B >= 0.98,
      '%IX0.4': this.isDown('start'),
      '%IX0.5': this.values.auto === true,
    };
  }

  wrong(text) {
    this.stats['wrong moves']++;
    this.violate(text);
  }

  move(dt, read) {
    const solenoid = { 'A+': read('%QX0.0'), 'A-': read('%QX0.1'), 'B+': read('%QX0.2'), 'B-': read('%QX0.3') };
    for (const name of ['A', 'B']) {
      const out = solenoid[`${name}+`], back = solenoid[`${name}-`];
      if (out && back) { this.violate(`both solenoids of cylinder ${name} are on`); continue; }
      const direction = out ? 1 : back ? -1 : this.valve[name];
      if (direction !== this.valve[name]) {
        this.valve[name] = direction;
        this.begin(`${name}${direction > 0 ? '+' : '-'}`);
      }
    }
    for (const name of ['A', 'B']) {
      this.rod[name] = Math.max(0, Math.min(1, this.rod[name] + this.valve[name] * dt / STROKE[name]));
    }
  }

  // A rod has started to move. Is it the next step, and has the last one ended?
  begin(move) {
    const own = move[0], other = own === 'A' ? 'B' : 'A';
    const arrived = this.valve[other] > 0 ? this.rod[other] >= 0.98 : this.rod[other] <= 0.02;
    const settled = arrived && (this.rod[own] <= 0.02 || this.rod[own] >= 0.98);
    if (move !== SEQUENCE[this.next]) this.wrong(`${move} started when ${SEQUENCE[this.next]} was due`);
    else if (!settled) this.wrong(`${move} started before the last movement had finished`);
    if (move === 'B+' && this.rod.A < 0.98) this.violate('the stamp came down on a part that was not clamped');
    const i = SEQUENCE.indexOf(move);
    if (move === 'A-' && this.next === i) this.stats['parts stamped']++;
    this.next = (i + 1) % SEQUENCE.length;
  }
}

export default {
  id: 'cylinders',
  title: 'Clamp and stamp',
  summary: 'Drive two pneumatic cylinders through A+ B+ B- A-, waiting for each to finish.',
  hint: 'Press Start for one cycle, or switch Repeat on.',
  io: [
    { address: '%IX0.0', label: 'a0: A is in' },
    { address: '%IX0.1', label: 'a1: A is out' },
    { address: '%IX0.2', label: 'b0: B is in' },
    { address: '%IX0.3', label: 'b1: B is out' },
    { address: '%IX0.4', label: 'Start button' },
    { address: '%IX0.5', label: 'Repeat switch' },
    { address: '%QX0.0', label: 'Solenoid A+' },
    { address: '%QX0.1', label: 'Solenoid A-' },
    { address: '%QX0.2', label: 'Solenoid B+' },
    { address: '%QX0.3', label: 'Solenoid B-' },
  ],
  controls: [{ id: 'start', label: 'Start', type: 'button' }, { id: 'auto', label: 'Repeat', type: 'toggle' }],
  create: (seed) => new Cylinders(seed),
};
