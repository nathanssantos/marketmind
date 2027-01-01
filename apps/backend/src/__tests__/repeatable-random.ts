import { beforeEach } from 'vitest';

const SEED = 20_260_101;
const MULTIPLIER = 48_271;
const MODULUS = 2 ** 31 - 1;

let state = SEED;

Math.random = () => {
  state = (state * MULTIPLIER) % MODULUS;
  return state / MODULUS;
};

beforeEach(() => {
  state = SEED;
});
