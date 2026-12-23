// The module bytes and the text view come from separate code. WABT, the standard
// WebAssembly toolkit, checks the bytes and reads the text back, and the two
// must describe the same module.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../src/compiler/index.js';
import { STDLIB_USE, EVERYTHING } from './programs.js';
import { generate } from './matiec/generate.js';

const wabt = await import('wabt').then((m) => m.default(), () => null);
const skip = wabt ? false : 'run npm install first';

const sources = {
  'every statement and type': EVERYTHING,
  'every standard block': STDLIB_USE,
  ...Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`random program ${i + 1}`, generate(i + 1)])),
};

for (const debug of [true, false]) {
  test(`bytes are valid and match the text (${debug ? 'with' : 'without'} debug hooks)`, { skip }, () => {
    for (const [name, source] of Object.entries(sources)) {
      const result = compile(source, { debug });
      assert.ok(result.ok, `${name}: ${result.diagnostics.map((d) => d.message).join('; ')}`);
      const fromBytes = wabt.readWasm(result.wasm, { readDebugNames: false });
      fromBytes.validate();
      const fromText = wabt.parseWat('module.wat', result.wat());
      fromText.resolveNames();
      fromText.validate();
      const again = wabt.readWasm(fromText.toBinary({}).buffer, { readDebugNames: false });
      assert.equal(again.toText({}), fromBytes.toText({}), name);
    }
  });
}
