// A road with one pedestrian crossing. Cars arrive and obey the lamps; people
// press the button, wait, and cross when their lamp is green.
import { Machine } from './base.js';

export const ROAD = { stopLine: 40, crossing: 52, length: 100, speed: 22, gap: 11, walkTime: 4 };
const AMBER_MIN = 2.9, WALK_MIN = 5;

export class Crossing extends Machine {
  constructor(seed) {
    super(seed);
    this.cars = [];                 // { x }
    this.people = [];               // { waited } or { crossing: seconds so far }
    this.nextCar = 0.5;
    this.nextPerson = 6 + this.random() * 6;
    this.lamps = { red: false, yellow: false, green: false, stop: false, walk: false };
    this.lit = { yellow: 0, walk: 0 };  // how long each has been on
    this.stats = { 'cars through': 0, 'people across': 0 };
    this.pressedByPeople = 0;
  }

  inputs() {
    return { '%IX0.0': this.isDown('walk') || this.time < this.pressedByPeople };
  }

  arrive() {
    this.people.push({ waited: 0 });
    this.pressedByPeople = this.time + 300;
  }

  move(dt, read) {
    const was = this.lamps;
    const now = {
      red: read('%QX0.0'), yellow: read('%QX0.1'), green: read('%QX0.2'),
      stop: read('%QX0.3'), walk: read('%QX0.4'),
    };
    this.lamps = now;

    if (now.walk && (now.green || now.yellow)) this.violate('cars and people were given the road at the same time');
    if (was.green && !now.green && now.red && !now.yellow) this.violate('the lamp went from green to red with no yellow');
    if (was.yellow && !now.yellow && this.lit.yellow < AMBER_MIN) this.violate('yellow was shorter than 3 seconds');
    if (was.walk && !now.walk && this.lit.walk < WALK_MIN) this.violate('the walk lamp was shorter than 5 seconds');
    this.lit.yellow = now.yellow ? this.lit.yellow + dt : 0;
    this.lit.walk = now.walk ? this.lit.walk + dt : 0;
    if (now.walk && !was.walk && this.cars.some((c) => c.x > ROAD.stopLine && c.x < ROAD.crossing)) {
      this.violate('the walk lamp came on with a car still on the crossing');
    }
    const dark = !now.red && !now.yellow && !now.green;
    if (dark && this.time > 500) this.violate('the road lamps are all off');

    this.moveCars(dt, now);
    this.movePeople(dt, now);
  }

  moveCars(dt, lamps) {
    let ahead = Infinity;
    for (const car of this.cars) {
      let next = car.x + ROAD.speed * dt;
      const before = car.x <= ROAD.stopLine;
      // Red always stops a car short of the line; yellow only if there is room to brake.
      const stop = lamps.red || !lamps.green && !lamps.yellow || (lamps.yellow && ROAD.stopLine - car.x > 8);
      if (before && stop) next = Math.min(next, ROAD.stopLine);
      next = Math.min(next, ahead - ROAD.gap);
      if (next > car.x) { car.x = next; car.waited = 0; } else car.waited += dt;
      if (car.waited > 45) this.violate('cars waited more than 45 seconds');
      if (car.x > ROAD.stopLine && car.x < ROAD.crossing && this.people.some((p) => p.crossing !== undefined)) {
        this.violate('a car drove over the crossing while someone was on it');
      }
      ahead = car.x;
    }
    while (this.cars.length && this.cars[0].x >= ROAD.length) { this.cars.shift(); this.stats['cars through']++; }
    this.nextCar -= dt;
    const last = this.cars[this.cars.length - 1];
    if (this.nextCar <= 0 && (!last || last.x >= ROAD.gap)) {
      if (this.cars.length < 8) this.cars.push({ x: 0, waited: 0 });
      this.nextCar = 1.5 + this.random() * 2.5;
    }
  }

  movePeople(dt, lamps) {
    this.nextPerson -= dt;
    if (this.nextPerson <= 0) {
      if (this.people.length < 4) this.arrive();
      this.nextPerson = 14 + this.random() * 12;
    }
    for (const person of this.people) {
      if (person.crossing !== undefined) person.crossing += dt;
      else if (lamps.walk) person.crossing = 0;
      else {
        person.waited += dt;
        if (person.waited > 40) this.violate('someone waited more than 40 seconds to cross');
      }
    }
    const done = this.people.filter((p) => p.crossing >= ROAD.walkTime).length;
    this.stats['people across'] += done;
    this.people = this.people.filter((p) => !(p.crossing >= ROAD.walkTime));
  }
}

export default {
  id: 'traffic',
  title: 'Pedestrian crossing',
  summary: 'Give cars and people the road in turn, with a clear gap between them.',
  hint: 'People press the button by themselves; you can press it too.',
  io: [
    { address: '%IX0.0', label: 'Walk request button' },
    { address: '%QX0.0', label: 'Car lamp red' },
    { address: '%QX0.1', label: 'Car lamp yellow' },
    { address: '%QX0.2', label: 'Car lamp green' },
    { address: '%QX0.3', label: 'Walk lamp: wait' },
    { address: '%QX0.4', label: 'Walk lamp: go' },
  ],
  controls: [{ id: 'walk', label: 'Walk button', type: 'button' }],
  create: (seed) => new Crossing(seed),
};
