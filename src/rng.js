// mulberry32: seeded PRNG returning floats in [0,1).
// rng.state is its 32-bit internal state (read / write): saving it and setting it back on a
// fresh rng resumes the same sequence (refresh recovery without replaying outcomes).
export function makeRng(seed) {
  let a = seed >>> 0;
  const rng = function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  Object.defineProperty(rng, 'state', { get: () => a, set: (v) => { a = v >>> 0; } });
  return rng;
}
