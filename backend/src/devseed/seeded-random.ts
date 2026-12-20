/**
 * A small deterministic random number generator (sfc32), seeded from a string: the same seed always
 * gives the same numbers. For fake data only.
 */
export class SeededRandom {
  private a: number
  private b: number
  private c: number
  private d = 1

  constructor(seed: string) {
    const hash = fnv1a64(seed)
    this.a = Number(hash >> 32n)
    this.b = Number(hash & 0xffff_ffffn)
    this.c = 42
    for (let i = 0; i < 16; i++) {
      this.float() // mix the seed in
    }
  }

  /** A number in [0, 1). */
  float(): number {
    const t = (((this.a + this.b) | 0) + this.d) | 0
    this.d = (this.d + 1) | 0
    this.a = this.b ^ (this.b >>> 9)
    this.b = (this.c + (this.c << 3)) | 0
    this.c = (this.c << 21) | (this.c >>> 11)
    this.c = (this.c + t) | 0
    return (t >>> 0) / 4_294_967_296
  }

  /** An integer in [0, n). */
  int(n: number): number {
    return Math.floor(this.float() * n)
  }

  /** Exponentially distributed with mean 1. */
  exponential(): number {
    return -Math.log(1 - this.float())
  }

  /** Normally distributed with mean 0 and standard deviation 1 (Box–Muller). */
  normal(): number {
    return Math.sqrt(-2 * Math.log(1 - this.float())) * Math.cos(2 * Math.PI * this.float())
  }
}

/** The 64-bit FNV-1a hash of a string's UTF-8 bytes. */
export function fnv1a64(text: string): bigint {
  let hash = 0xcbf2_9ce4_8422_2325n
  for (const byte of new TextEncoder().encode(text)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100_0000_01b3n)
  }
  return hash
}
