import { s, attr } from '../dom.js';
import { GEOMETRY } from '../../machines/sorter.js';

const X = (u) => 20 + u * 3.6;

export default function (svg) {
  attr(svg, 'viewBox', '0 0 400 190');
  const stripes = s('line', { x1: X(0), y1: 112, x2: X(100), y2: 112, class: 'belt-stripes' });
  const boxes = s('g');
  const rod = s('rect', { x: X(GEOMETRY.pusher) - 4, y: 140, width: 8, height: 22, class: 'steel' });
  const plate = s('rect', { x: X(GEOMETRY.pusher) - 18, y: 136, width: 36, height: 6, class: 'steel' });
  const beam = (dy, label) => {
    const line = s('line', { x1: X(GEOMETRY.beams) + dy, y1: 76, x2: X(GEOMETRY.beams) + dy, y2: 148, class: 'beam' });
    return [line, s('text', { x: X(GEOMETRY.beams) + dy, y: 70, 'text-anchor': dy < 0 ? 'end' : 'start' }, label)];
  };
  const [low, lowLabel] = beam(-4, 'low beam');
  const [high, highLabel] = beam(4, 'high beam');
  const motor = s('circle', { cx: X(100) + 6, cy: 112, r: 9, class: 'lamp green' });
  svg.replaceChildren(
    s('rect', { x: X(0) - 6, y: 88, width: X(100) - X(0) + 12, height: 48, class: 'belt' }), stripes,
    s('rect', { x: X(GEOMETRY.pusher) - 34, y: 20, width: 68, height: 56, class: 'bin' }),
    s('text', { x: X(GEOMETRY.pusher), y: 14, 'text-anchor': 'middle' }, 'side bin: tall'),
    s('text', { x: X(100), y: 152, 'text-anchor': 'end' }, 'end: short'),
    low, high, lowLabel, highLabel, motor,
    s('rect', { x: X(GEOMETRY.pusher) - 12, y: 162, width: 24, height: 22, class: 'body' }),
    s('text', { x: X(GEOMETRY.pusher) + 18, y: 178 }, 'pusher'),
    rod, plate, boxes,
  );
  let offset = 0, last = 0;

  return (machine) => {
    if (machine.belt) offset += (machine.time - last) / 1000 * GEOMETRY.speed * 3.6;
    last = machine.time;
    attr(stripes, 'stroke-dashoffset', (-offset % 24).toFixed(1));
    attr(motor, 'data-on', machine.belt);
    const beamed = machine.under(GEOMETRY.beams);
    attr(low, 'data-on', beamed !== undefined);
    attr(high, 'data-on', beamed?.tall === true);
    // Fully out, the plate has crossed most of the belt.
    attr(plate, 'transform', `translate(0 ${(-machine.pusher * 40).toFixed(1)})`);
    attr(rod, 'height', (22 + machine.pusher * 40).toFixed(1));
    attr(rod, 'y', (140 - machine.pusher * 40).toFixed(1));
    boxes.replaceChildren(...machine.boxes.map((box) => {
      const size = box.tall ? 30 : 24;
      const x = X(box.x) - size / 2, y = 112 - size / 2;
      const g = s('g', { class: box.tall ? 'box tall' : 'box' }, s('rect', { x, y, width: size, height: size }));
      if (box.tall) g.append(s('rect', { x: x + 5, y: y + 5, width: size - 10, height: size - 10 }));
      return g;
    }));
  };
}
