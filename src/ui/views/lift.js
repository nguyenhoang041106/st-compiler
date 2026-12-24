import { s, attr } from '../dom.js';
import { SHAFT } from '../../machines/lift.js';

const FLOOR = 58, BASE = 180;
const Y = (height) => BASE - 50 - (height / SHAFT.pitch) * FLOOR;

export default function (svg) {
  attr(svg, 'viewBox', '0 0 400 190');
  const car = s('rect', { x: 164, width: 72, height: 48, class: 'car-body' });
  const left = s('rect', { height: 40, class: 'door' }), right = s('rect', { height: 40, class: 'door' });
  const lamps = [], waiting = [];
  const fixed = [s('rect', { x: 158, y: 6, width: 84, height: BASE - 4, class: 'shaft' })];
  ['ground', 'first', 'second'].forEach((name, f) => {
    const y = BASE - f * FLOOR;
    const lamp = s('circle', { cx: 264, cy: y - 24, r: 8, class: 'lamp amber' });
    const person = s('g', { class: 'person' }, s('circle', { cx: 149, cy: y - 28, r: 5 }), s('rect', { x: 144, y: y - 21, width: 10, height: 18, rx: 4 }));
    lamps.push(lamp); waiting.push(person);
    fixed.push(s('line', { x1: 36, y1: y, x2: 158, y2: y, class: 'vessel' }), s('line', { x1: 242, y1: y, x2: 340, y2: y, class: 'vessel' }),
      s('text', { x: 36, y: y - 6 }, `${name} floor`), lamp, s('text', { x: 278, y: y - 20 }, 'called'), person);
  });
  const arrow = s('text', { x: 250, y: 16 });
  svg.replaceChildren(...fixed, car, left, right, arrow);

  return (machine) => {
    const y = Y(machine.at);
    attr(car, 'y', y.toFixed(1));
    const width = 30 * (1 - machine.door);
    for (const [node, x] of [[left, 170], [right, 230 - width]]) {
      attr(node, 'x', x.toFixed(1)); attr(node, 'y', (y + 4).toFixed(1)); attr(node, 'width', width.toFixed(1));
    }
    lamps.forEach((lamp, f) => attr(lamp, 'data-on', machine.lamps[f]));
    waiting.forEach((person, f) => attr(person, 'visibility', machine.waiting[f] === null ? 'hidden' : 'visible'));
    const direction = machine.motor > 0 ? 'going up' : machine.motor < 0 ? 'going down' : '';
    if (arrow.textContent !== direction) arrow.textContent = direction;
  };
}
