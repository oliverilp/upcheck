/** A seeded pseudo-random source: the same seed always gives the same numbers. */
export type Random = {
  /** In [0, 1). */
  float(): number
  /** An integer in [0, n). */
  int(n: number): number
  /** Exponentially distributed with mean 1. */
  exp(): number
  /** Normally distributed with mean 0 and standard deviation 1. */
  normal(): number
}

/** mulberry32: small, fast and good enough for fake data. */
export function createRandom(seed: number): Random {
  let state = seed >>> 0
  const float = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  return {
    float,
    int: (n) => Math.floor(float() * n),
    exp: () => -Math.log(1 - float()),
    normal: () => Math.sqrt(-2 * Math.log(1 - float())) * Math.cos(2 * Math.PI * float()),
  }
}

/** A 32-bit FNV-1a hash of the text, to derive a stable seed per endpoint. */
export function hashSeed(text: string): number {
  let hash = 0x811c9dc5
  for (const byte of new TextEncoder().encode(text)) {
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0
  }
  return hash
}
