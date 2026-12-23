import { s, attr, text } from '../dom.js';

export default function (svg) {
  attr(svg, 'viewBox', '0 0 400 190');
  const rodA = s('rect', { x: 120, y: 132, height: 10, class: 'steel' });
  const jaw = s('rect', { y: 120, width: 8, height: 34, class: 'steel' });
  const rodB = s('rect', { x: 217, y: 72, width: 10, class: 'steel' });
  const die = s('rect', { x: 205, width: 34, height: 12, class: 'steel' });
  const mark = s('rect', { x: 212, y: 128, width: 20, height: 4, class: 'mark' });
  const sensor = (x, y, label) => {
    const node = s('circle', { cx: x, cy: y, r: 6, class: 'lamp amber' });
    return { node, parts: [node, s('text', { x: x, y: y - 10, 'text-anchor': 'middle' }, label)] };
  };
  const a0 = sensor(36, 118, 'a0'), a1 = sensor(104, 118, 'a1'), b0 = sensor(256, 20, 'b0'), b1 = sensor(256, 62, 'b1');
  const count = s('text', { x: 390, y: 180, 'text-anchor': 'end' });
  svg.replaceChildren(
    s('rect', { x: 20, y: 122, width: 100, height: 30, class: 'body' }), s('text', { x: 70, y: 168, 'text-anchor': 'middle' }, 'A: clamp'),
    s('rect', { x: 202, y: 8, width: 40, height: 64, class: 'body' }), s('text', { x: 192, y: 20, 'text-anchor': 'end' }, 'B: stamp'),
    s('line', { x1: 140, y1: 156, x2: 300, y2: 156, class: 'vessel' }),
    s('rect', { x: 196, y: 128, width: 52, height: 28, class: 'part' }),
    s('rect', { x: 248, y: 124, width: 10, height: 32, class: 'body' }),
    rodA, jaw, rodB, die, mark,
    ...a0.parts, ...a1.parts, ...b0.parts, ...b1.parts, count,
  );
  let stamped = false;

  return (machine) => {
    const { A, B } = machine.rod;
    // The jaw travels from just outside the cylinder to the face of the part.
    const tip = 130 + A * 58;
    attr(rodA, 'width', (tip - 120).toFixed(1));
    attr(jaw, 'x', tip.toFixed(1));
    const depth = 74 + B * 42;
    attr(rodB, 'height', (depth - 72).toFixed(1));
    attr(die, 'y', depth.toFixed(1));
    if (B >= 0.98) stamped = true;
    if (A <= 0.02) stamped = false;       // the finished part is taken away
    attr(mark, 'visibility', stamped ? 'visible' : 'hidden');
    const read = machine.inputs();
    for (const [node, address] of [[a0, '%IX0.0'], [a1, '%IX0.1'], [b0, '%IX0.2'], [b1, '%IX0.3']]) attr(node.node, 'data-on', read[address]);
    text(count, `parts finished: ${machine.stats['parts stamped']}`);
  };
}
