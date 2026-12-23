// Random programs, run here and through MATIEC; every variable is compared after
// every scan. SEEDS=500 runs a longer campaign, FIRST=1000 moves the range.
import test from 'node:test';
import { available, compare } from './harness.js';
import { generate } from './generate.js';

const skip = available ? false : 'MATIEC not found (set MATIEC_DIR)';
const first = Number(process.env.FIRST ?? 1);
const count = Number(process.env.SEEDS ?? 40);

test(`${count} random programs behave as under MATIEC`, { skip }, async (t) => {
  let values = 0;
  for (let seed = first; seed < first + count; seed++) {
    values += await compare(generate(seed), { scans: 4, label: `seed ${seed}` });
  }
  t.diagnostic(`${values} values compared`);
});
