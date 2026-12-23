// Standard functions. `params` gives the formal names, `rest` marks functions
// that take any number of trailing arguments.

export const BUILTINS = {
  ABS: { params: ['IN'] },
  SQRT: { params: ['IN'] }, LN: { params: ['IN'] }, LOG: { params: ['IN'] }, EXP: { params: ['IN'] },
  SIN: { params: ['IN'] }, COS: { params: ['IN'] }, TAN: { params: ['IN'] },
  ASIN: { params: ['IN'] }, ACOS: { params: ['IN'] }, ATAN: { params: ['IN'] },
  EXPT: { params: ['IN1', 'IN2'] },
  MIN: { params: ['IN1', 'IN2'], rest: true }, MAX: { params: ['IN1', 'IN2'], rest: true },
  LIMIT: { params: ['MN', 'IN', 'MX'] },
  SEL: { params: ['G', 'IN0', 'IN1'] },
  MUX: { params: ['K', 'IN0'], rest: true },
  SHL: { params: ['IN', 'N'] }, SHR: { params: ['IN', 'N'] }, ROL: { params: ['IN', 'N'] }, ROR: { params: ['IN', 'N'] },
  TRUNC: { params: ['IN'] },
  TIME: { params: [] },
};

export const REAL_FUNCTIONS = new Set(['SQRT', 'LN', 'LOG', 'EXP', 'SIN', 'COS', 'TAN', 'ASIN', 'ACOS', 'ATAN']);
