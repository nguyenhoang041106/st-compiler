import { s, attr, text } from '../dom.js';
import { TANK } from '../../machines/tank.js';

const TOP = 34, HEIGHT = 130;
const Y = (level) => TOP + HEIGHT - (level / TANK.full) * HEIGHT;

export default function (svg) {
  attr(svg, 'viewBox', '0 0 400 190');
  const water = s('rect', { x: 62, width: 96, class: 'water' });
  const inflow = s('line', { x1: 82, y1: 27, x2: 82, class: 'flow' });
  const outflow = s('line', { x1: 166, y1: 155, x2: 196, y2: 155, class: 'flow' });
  const setpoint = s('line', { x1: 54, x2: 166, class: 'setpoint' });
  const alarm = s('circle', { cx: 148, cy: 18, r: 8, class: 'lamp red' });
  const level = s('text', { x: 110, y: 184, 'text-anchor': 'middle' });
  const trace = s('polyline', { class: 'trace' }), target = s('polyline', { class: 'trace setpoint' });
  svg.replaceChildren(
    s('path', { d: 'M20 14 H82 V26', class: 'pipe' }),
    water, inflow, outflow,
    s('path', { d: `M60 ${TOP - 6} V${TOP + HEIGHT + 2} H160 V${TOP - 6}`, class: 'vessel' }),
    s('line', { x1: 160, y1: Y(TANK.alarm), x2: 170, y2: Y(TANK.alarm), class: 'vessel' }),
    s('text', { x: 172, y: Y(TANK.alarm) + 4 }, '900'),
    setpoint, alarm,
    s('text', { x: 20, y: 30 }, 'valve'), s('text', { x: 172, y: 170 }, 'demand'),
    level,
    s('rect', { x: 236, y: TOP, width: 154, height: HEIGHT, class: 'chart' }),
    s('text', { x: 390, y: TOP - 8, 'text-anchor': 'end' }, 'last minute'),
    target, trace,
  );

  return (machine) => {
    attr(water, 'y', Y(machine.level).toFixed(1));
    attr(water, 'height', (TOP + HEIGHT - Y(machine.level)).toFixed(1));
    attr(inflow, 'y2', Y(machine.level).toFixed(1));
    attr(inflow, 'stroke-width', (machine.valve / 1000 * 9).toFixed(1));
    attr(outflow, 'stroke-width', (machine.level > 1 ? machine.values.demand / 50 * 9 : 0).toFixed(1));
    attr(setpoint, 'y1', Y(machine.values.setpoint)); attr(setpoint, 'y2', Y(machine.values.setpoint));
    attr(alarm, 'data-on', machine.alarm);
    text(level, `level ${Math.round(machine.level)}`);
    const points = (key) => machine.history.map((h, i) => `${236 + i * (154 / 119)},${Y(h[key]).toFixed(1)}`).join(' ');
    attr(trace, 'points', points('level'));
    attr(target, 'points', points('setpoint'));
  };
}
