import { s, attr } from '../dom.js';
import { ROAD } from '../../machines/traffic.js';

const X = (u) => 10 + u * 3.8;

export default function (svg) {
  attr(svg, 'viewBox', '0 0 400 190');
  const lamp = (x, y, colour) => s('circle', { cx: x, cy: y, r: 8, class: `lamp ${colour}` });
  const red = lamp(X(ROAD.stopLine) - 14, 16, 'red'), yellow = lamp(X(ROAD.stopLine) - 14, 36, 'amber'), green = lamp(X(ROAD.stopLine) - 14, 56, 'green');
  const stop = lamp(X(ROAD.crossing) + 18, 30, 'red'), walk = lamp(X(ROAD.crossing) + 18, 50, 'green');
  const cars = s('g'), people = s('g');
  const zebra = Array.from({ length: 6 }, (_, i) => s('rect', { x: X(ROAD.stopLine) + 6, y: 80 + i * 13, width: X(ROAD.crossing) - X(ROAD.stopLine) - 8, height: 7, class: 'zebra' }));
  svg.replaceChildren(
    s('rect', { x: 0, y: 76, width: 400, height: 80, class: 'road' }),
    ...zebra,
    s('line', { x1: X(ROAD.stopLine), y1: 78, x2: X(ROAD.stopLine), y2: 154, class: 'stop-line' }),
    s('rect', { x: X(ROAD.stopLine) - 26, y: 4, width: 24, height: 64, rx: 4, class: 'body' }),
    red, yellow, green,
    s('rect', { x: X(ROAD.crossing) + 6, y: 18, width: 24, height: 44, rx: 4, class: 'body' }),
    stop, walk,
    s('text', { x: X(ROAD.crossing) + 36, y: 34 }, 'wait'), s('text', { x: X(ROAD.crossing) + 36, y: 54 }, 'walk'),
    cars, people,
  );

  return (machine) => {
    for (const [node, on] of [[red, 'red'], [yellow, 'yellow'], [green, 'green'], [stop, 'stop'], [walk, 'walk']]) attr(node, 'data-on', machine.lamps[on]);
    cars.replaceChildren(...machine.cars.map((c) => s('rect', { x: X(c.x) - 34, y: 100, width: 32, height: 20, rx: 5, class: 'car' })));
    let waiting = 0;
    people.replaceChildren(...machine.people.map((p) => {
      const across = p.crossing === undefined ? null : p.crossing / ROAD.walkTime;
      const x = X((ROAD.stopLine + ROAD.crossing) / 2) + (across === null ? (waiting++ % 4) * 13 - 20 : 0);
      const y = across === null ? 172 : 166 - across * 102;
      return s('g', { class: 'person' }, s('circle', { cx: x, cy: y - 7, r: 4 }), s('rect', { x: x - 4, y: y - 2, width: 8, height: 11, rx: 3 }));
    }));
  };
}
