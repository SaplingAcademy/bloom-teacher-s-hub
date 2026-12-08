/** Randomness helpers. Every generator takes an injectable RNG so tests are deterministic. */
export type Rng = () => number;

/** mulberry32: small, fast, good enough for layouts and shuffles. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const randomInt = (max: number, rng: Rng = Math.random) => Math.floor(rng() * max);

/** Fisher–Yates; returns a new array. */
export function shuffle<T>(items: readonly T[], rng: Rng = Math.random): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1, rng);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Shuffle that avoids returning the original order when another order exists (scrambled words,
 * sentences): a few retries, then a rotation as a deterministic fallback.
 */
export function shuffleChanged<T>(
  items: readonly T[],
  same: (a: T, b: T) => boolean = Object.is,
  rng: Rng = Math.random,
): T[] {
  const differs = (list: readonly T[]) => list.some((v, i) => !same(v, items[i]));
  if (items.length < 2 || !items.some((v) => !same(v, items[0]))) return items.slice();
  for (let attempt = 0; attempt < 8; attempt++) {
    const out = shuffle(items, rng);
    if (differs(out)) return out;
  }
  for (let k = 1; k < items.length; k++) {
    const rotated = [...items.slice(k), ...items.slice(0, k)];
    if (differs(rotated)) return rotated;
  }
  return items.slice();
}

/** Short id for editor rows (matches the `^[A-Za-z0-9_-]{1,40}$` rule used everywhere). */
export function newItemId(): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0"))
    .join("")
    .slice(0, 10);
}

/** Unguessable share token (32 random bytes, hex). */
export function newShareToken(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
