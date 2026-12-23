// Fixed layout of the linear memory.
export const MEMORY = Object.freeze({
  TIME: 0,                 // i64, milliseconds since start
  I: 16, I_SIZE: 256,      // process image: inputs
  Q: 272, Q_SIZE: 256,     // process image: outputs
  M: 528, M_SIZE: 512,     // flags
  DATA: 1040,              // variables start here
  PAGE: 65536,
  MAX_BYTES: 16 * 1024 * 1024,
});
