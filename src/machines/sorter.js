// A belt carries boxes past two light beams to a pusher. Tall boxes must be
// pushed into the side bin; short ones ride on to the end.
import { Machine } from './base.js';

export const GEOMETRY = { length: 100, speed: 20, box: 8, beams: 25, pusher: 60, stroke: 0.25 };

export class Sorter extends Machine {
  constructor(seed) {
    super(seed);
    this.boxes = [];                // { x, tall }
    this.pusher = 0;                // 0 retracted, 1 fully out
    this.belt = false;
    this.nextBox = 0.5;             // seconds until the next one may arrive
    this.made = 0;
    this.stats = { 'tall boxes in the side bin': 0, 'short boxes at the end': 0, 'sorted wrongly': 0 };
  }

  under(at, half = GEOMETRY.box / 2) { return this.boxes.find((b) => Math.abs(b.x - at) <= half); }

  inputs() {
    const beam = this.under(GEOMETRY.beams);
    return {
      '%IX0.0': beam !== undefined,
      '%IX0.1': beam?.tall === true,
      '%IX0.2': this.under(GEOMETRY.pusher) !== undefined,
      '%IX0.3': this.pusher < 0.05,
      '%IX0.4': this.isDown('start'),
      '%IX0.5': !this.isDown('stop'),       // normally closed
    };
  }

  move(dt, read) {
    this.belt = read('%QX0.0');
    const out = read('%QX0.1');
    const before = this.pusher;
    this.pusher = Math.max(0, Math.min(1, this.pusher + (out ? dt : -dt) / GEOMETRY.stroke));

    if (this.pusher >= 0.9 && before < 0.9) {
      const box = this.under(GEOMETRY.pusher, 5);
      if (box) {
        this.boxes.splice(this.boxes.indexOf(box), 1);
        if (box.tall) this.stats['tall boxes in the side bin']++;
        else this.wrong('a short box was pushed into the side bin');
      }
    }

    if (!this.belt) return;
    for (const box of this.boxes) {
      const next = box.x + GEOMETRY.speed * dt;
      const face = GEOMETRY.pusher - 5;
      if (this.pusher > 0.3 && box.x < face && next >= face) this.violate('a box ran into the pusher while it was out');
      box.x = next;
    }
    while (this.boxes.length && this.boxes[0].x >= GEOMETRY.length) {
      if (this.boxes.shift().tall) this.wrong('a tall box went off the end of the belt');
      else this.stats['short boxes at the end']++;
    }
    this.nextBox -= dt;
    const last = this.boxes[this.boxes.length - 1];
    if (this.nextBox <= 0 && (!last || last.x > 20)) {
      this.boxes.push({ x: 0, tall: this.random() < 0.5, id: ++this.made });
      this.nextBox = 1.8 + this.random() * 1.7;
    }
  }

  wrong(text) {
    this.stats['sorted wrongly']++;
    this.violate(text);
  }
}

export default {
  id: 'sorter',
  title: 'Box sorter',
  summary: 'Push the tall boxes into the side bin and let the short ones ride to the end.',
  hint: 'Press Start on the machine.',
  io: [
    { address: '%IX0.0', label: 'Low beam: a box is there' },
    { address: '%IX0.1', label: 'High beam: the box is tall' },
    { address: '%IX0.2', label: 'Box in front of the pusher' },
    { address: '%IX0.3', label: 'Pusher is retracted' },
    { address: '%IX0.4', label: 'Start button' },
    { address: '%IX0.5', label: 'Stop button (normally closed)' },
    { address: '%QX0.0', label: 'Belt motor' },
    { address: '%QX0.1', label: 'Pusher out' },
  ],
  controls: [{ id: 'start', label: 'Start', type: 'button' }, { id: 'stop', label: 'Stop', type: 'button' }],
  create: (seed) => new Sorter(seed),
};
