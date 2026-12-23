// Moves breakpoint line numbers when an edit adds or removes lines above them.
// The edit is taken to be the block between the lines that did not change at the
// top and those that did not change at the bottom.
export function shiftBreakpoints(before, after, breakpoints) {
  const a = before.split('\n'), b = after.split('\n');
  let top = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  let bottom = 0;
  while (bottom < a.length - top && bottom < b.length - top && a[a.length - 1 - bottom] === b[b.length - 1 - bottom]) bottom++;
  const moved = new Set();
  for (const line of breakpoints) {
    if (line <= top) moved.add(line);
    else if (line > a.length - bottom) moved.add(line + b.length - a.length);
    else if (line - top <= b.length - top - bottom) moved.add(line);    // inside the edited block
  }
  return [...moved].sort((x, y) => x - y);
}
