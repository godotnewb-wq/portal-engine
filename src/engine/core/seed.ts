/**
 * Seeded randomness: the same seed always gives the same numbers, so a game's rolls can be replayed and tests can fix
 * them. The two functions are well-known public-domain algorithms, written here for this engine.
 */

/**
 * A character's own seed, from their id alone (32-bit FNV-1a over its UTF-16 code units): who else is in the game, or
 * in what order, never changes anyone's rolls.
 */
export function seedOf(id: string): number {
  const FNV_OFFSET = 2166136261
  const FNV_PRIME = 16777619
  let hash = FNV_OFFSET
  for (const unit of Array.from({ length: id.length }, (_, i) => id.charCodeAt(i))) {
    hash = Math.imul(hash ^ unit, FNV_PRIME)
  }
  return hash >>> 0
}

/** A source of numbers in [0, 1) from a seed (Mulberry32): the same seed, the same numbers in the same order. */
export function draws(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let z = state
    z = Math.imul(z ^ (z >>> 15), z | 1)
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61)
    return ((z ^ (z >>> 14)) >>> 0) / 2 ** 32
  }
}
