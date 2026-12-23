// What every simulated machine shares. A machine knows nothing about the
// compiler: it offers input values by PLC address, reads output values by
// address, and keeps a list of the things that went wrong.

export function random(seed) {
  let state = (Math.imul(seed, 2654435761) >>> 0) || 1;
  return () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state / 2 ** 32;
  };
}

export class Machine {
  constructor(seed = 1) {
    this.random = random(seed);
    this.time = 0;                  // milliseconds of machine time
    this.violations = [];           // { time, text }
    this.pressed = new Map();       // momentary button -> time it is released
    this.values = {};               // switches and sliders
  }

  violate(text) {
    // A fault that persists is one report, not one per scan.
    const last = [...this.violations].reverse().find((v) => v.text === text);
    if (last && this.time - last.time < 3000) { last.time = this.time; return; }
    this.violations.push({ time: this.time, text });
    if (this.violations.length > 100) this.violations.shift();
  }

  // A push button stays down long enough for a scan to see it.
  press(id, ms = 200) { this.pressed.set(id, this.time + ms); }
  isDown(id) { return (this.pressed.get(id) ?? 0) > this.time; }
  set(id, value) { this.values[id] = value; }

  step(dt, read) {
    this.time += dt;
    this.move(dt / 1000, read);
  }
}

// Runs a PLC and a machine together: inputs in, one scan, outputs out.
export function connect(plc, machine) {
  for (const [address, value] of Object.entries(machine.inputs())) plc.writeDirect(address, value);
}

export function cycle(plc, machine, dt = 10) {
  connect(plc, machine);
  plc.scan(dt);
  machine.step(dt, (address) => plc.readDirect(address));
}
