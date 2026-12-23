// A lift with three floors, a door, and a call button on each floor.
import { Machine } from './base.js';

export const SHAFT = { floors: 3, pitch: 100, speed: 40, doorTime: 1, level: 2 };
const FLOOR_NAMES = ['ground floor', 'first floor', 'second floor'];

export class Lift extends Machine {
  constructor(seed) {
    super(seed);
    this.at = 0;                    // height: 0 is the ground floor
    this.door = 0;                  // 0 closed, 1 open
    this.motor = 0;                 // -1 down, 0 stopped, 1 up
    this.lamps = [false, false, false];
    this.waiting = [null, null, null];  // seconds each floor has been waiting
    this.nextCall = 3;
    this.automatic = [0, 0, 0];     // time until which an arriving person holds a button
    this.stats = { 'calls served': 0, 'longest wait (s)': 0 };
    this.values = { visitors: true };
  }

  floor() {
    const f = Math.round(this.at / SHAFT.pitch);
    return Math.abs(this.at - f * SHAFT.pitch) <= SHAFT.level ? f : null;
  }

  held(f) { return this.isDown(`call${f}`) || this.time < this.automatic[f]; }

  inputs() {
    const floor = this.floor();
    return {
      '%IX0.0': this.held(0), '%IX0.1': this.held(1), '%IX0.2': this.held(2),
      '%IX0.3': floor === 0, '%IX0.4': floor === 1, '%IX0.5': floor === 2,
      '%IX0.6': this.door <= 0.001, '%IX0.7': this.door >= 0.999,
    };
  }

  move(dt, read) {
    const up = read('%QX0.0'), down = read('%QX0.1'), open = read('%QX0.2');
    this.lamps = [read('%QX0.3'), read('%QX0.4'), read('%QX0.5')];
    if (up && down) this.violate('the motor was told to go up and down at once');
    this.motor = up && !down ? 1 : down && !up ? -1 : 0;

    if (this.motor && this.door > 0.001) this.violate('the lift moved with its door open');
    if (open && this.floor() === null) this.violate('the door was opened between floors');
    this.door = Math.max(0, Math.min(1, this.door + (open ? dt : -dt) / SHAFT.doorTime));

    this.at += this.motor * SHAFT.speed * dt;
    const top = (SHAFT.floors - 1) * SHAFT.pitch;
    if (this.at < -4 || this.at > top + 4) this.violate('the lift ran past the end of the shaft');
    this.at = Math.max(-5, Math.min(top + 5, this.at));

    for (let f = 0; f < SHAFT.floors; f++) {
      if (this.held(f) && this.waiting[f] === null) this.waiting[f] = 0;
      if (this.waiting[f] === null) continue;
      if (this.door >= 0.999 && this.floor() === f) {
        this.stats['calls served']++;
        this.stats['longest wait (s)'] = Math.max(this.stats['longest wait (s)'], Math.round(this.waiting[f]));
        this.waiting[f] = null;
        continue;
      }
      this.waiting[f] += dt;
      if (this.waiting[f] > 30) this.violate(`the call from the ${FLOOR_NAMES[f]} waited more than 30 seconds`);
    }

    if (!this.values.visitors) return;
    this.nextCall -= dt;
    if (this.nextCall <= 0) {
      this.automatic[Math.floor(this.random() * SHAFT.floors)] = this.time + 300;
      this.nextCall = 3 + this.random() * 6;
    }
  }
}

export default {
  id: 'lift',
  title: 'Three-floor lift',
  summary: 'Answer the calls without moving while the door is open.',
  hint: 'Visitors press the buttons; you can press them too.',
  io: [
    { address: '%IX0.0', label: 'Call button, ground floor' },
    { address: '%IX0.1', label: 'Call button, first floor' },
    { address: '%IX0.2', label: 'Call button, second floor' },
    { address: '%IX0.3', label: 'Car is at the ground floor' },
    { address: '%IX0.4', label: 'Car is at the first floor' },
    { address: '%IX0.5', label: 'Car is at the second floor' },
    { address: '%IX0.6', label: 'Door fully closed' },
    { address: '%IX0.7', label: 'Door fully open' },
    { address: '%QX0.0', label: 'Motor up' },
    { address: '%QX0.1', label: 'Motor down' },
    { address: '%QX0.2', label: 'Door open (closes when off)' },
    { address: '%QX0.3', label: 'Call lamp, ground floor' },
    { address: '%QX0.4', label: 'Call lamp, first floor' },
    { address: '%QX0.5', label: 'Call lamp, second floor' },
  ],
  controls: [
    { id: 'call2', label: 'Call 2nd', type: 'button' },
    { id: 'call1', label: 'Call 1st', type: 'button' },
    { id: 'call0', label: 'Call ground', type: 'button' },
    { id: 'visitors', label: 'Visitors', type: 'toggle' },
  ],
  create: (seed) => new Lift(seed),
};
