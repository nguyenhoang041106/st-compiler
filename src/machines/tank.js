// A water tank fed through a proportional valve and drained by a demand you set.
// The level is read as an analog value from 0 to 1000.
import { Machine } from './base.js';

export const TANK = { full: 1000, inflow: 80, alarm: 900 };

export class Tank extends Machine {
  constructor(seed) {
    super(seed);
    this.level = 300;
    this.valve = 0;                 // 0..1000
    this.alarm = false;
    this.values = { setpoint: 500, demand: 30 };
    this.history = [];              // { level, setpoint } twice a second
    this.nextSample = 0;
    this.stats = { level: 300, 'valve %': 0 };
  }

  inputs() {
    return {
      '%IW0': Math.round(this.level),
      '%IW1': Math.round(this.values.setpoint),
      '%IX4.0': this.level >= TANK.alarm,
    };
  }

  move(dt, read) {
    const command = read('%QW2');
    this.valve = Math.max(0, Math.min(1000, command > 32767 ? command - 65536 : command));
    this.alarm = read('%QX0.0');
    const out = this.values.demand * Math.sqrt(Math.max(0, this.level) / 500);
    this.level += (TANK.inflow * this.valve / 1000 - out) * dt;
    if (this.level >= TANK.full) { this.level = TANK.full; this.violate('the tank overflowed'); }
    if (this.level <= 1) { this.level = Math.max(0, this.level); this.violate('the tank ran empty'); }
    if (this.level >= TANK.alarm + 20 && !this.alarm) this.violate('the level passed 920 with the alarm lamp off');
    this.stats.level = Math.round(this.level);
    this.stats['valve %'] = Math.round(this.valve / 10);
    if (this.time >= this.nextSample) {
      this.history.push({ level: this.level, setpoint: this.values.setpoint });
      if (this.history.length > 120) this.history.shift();
      this.nextSample = this.time + 500;
    }
  }
}

export default {
  id: 'tank',
  title: 'Tank level',
  summary: 'Hold the water at the setpoint with a PI controller while the demand changes.',
  hint: 'Move the setpoint and demand sliders.',
  io: [
    { address: '%IW0', label: 'Level, 0 to 1000' },
    { address: '%IW1', label: 'Setpoint' },
    { address: '%IX4.0', label: 'High level switch (900)' },
    { address: '%QW2', label: 'Inlet valve, 0 to 1000' },
    { address: '%QX0.0', label: 'High level alarm lamp' },
  ],
  controls: [
    { id: 'setpoint', label: 'Setpoint', type: 'range', min: 100, max: 850, step: 10 },
    { id: 'demand', label: 'Demand', type: 'range', min: 0, max: 50, step: 1 },
  ],
  create: (seed) => new Tank(seed),
};
