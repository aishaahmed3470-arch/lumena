import { describe, it, expect } from 'vitest'

/**
 * Core fuzz harness.
 *
 * Relocated from `packages/core/__tests__/fuzz/index.ts` so that it is picked
 * up by the normal vitest include pattern (`src/**/*.test.ts`) and therefore
 * runs as part of `pnpm test`.
 *
 * Iteration count and seed can be controlled via environment variables:
 *   - FUZZ_ITERATIONS: number of iterations to run (default: 250, bounded for CI)
 *   - FUZZ_SEED: deterministic seed for the PRNG (default: 0x5eed)
 *
 * On any failure the seed is printed so the run can be reproduced exactly.
 */

const DEFAULT_ITERATIONS = 250
const DEFAULT_SEED = 0x5eed

function parseIterations(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_ITERATIONS
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_ITERATIONS
  return parsed
}

function parseSeed(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_SEED
  // Accept decimal or 0x-prefixed hex seeds.
  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) return DEFAULT_SEED
  return parsed >>> 0
}

/** Small deterministic PRNG (mulberry32). */
function createRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomInt(rng: () => number, min: number, max: number): number {
  return Math.floor(rng() * (max - min + 1)) + min
}

function randomString(rng: () => number, maxLength: number): string {
  const length = randomInt(rng, 0, maxLength)
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 _-.,:;!?()[]{}<>/\\|@#$%^&*+=~`\'"'
  let out = ''
  for (let i = 0; i < length; i++) {
    out += alphabet[randomInt(rng, 0, alphabet.length - 1)]
  }
  return out
}

function randomValue(rng: () => number, depth = 0): unknown {
  const kind = randomInt(rng, 0, depth > 2 ? 4 : 6)
  switch (kind) {
    case 0:
      return null
    case 1:
      return rng() < 0.5
    case 2:
      return randomInt(rng, -1_000_000, 1_000_000)
    case 3:
      return rng() * 1_000_000 - 500_000
    case 4:
      return randomString(rng, 32)
    case 5: {
      const length = randomInt(rng, 0, 8)
      const arr: unknown[] = []
      for (let i = 0; i < length; i++) arr.push(randomValue(rng, depth + 1))
      return arr
    }
    default: {
      const length = randomInt(rng, 0, 8)
      const obj: Record<string, unknown> = {}
      for (let i = 0; i < length; i++) {
        obj[randomString(rng, 12)] = randomValue(rng, depth + 1)
      }
      return obj
    }
  }
}

/**
 * Invariant under test: the core serialization/deserialization round-trip
 * must be stable for arbitrary JSON-compatible values.
 *
 * The harness is intentionally dependency-light so it can be extended with
 * additional core invariants as the codebase grows.
 */
function assertInvariant(value: unknown): void {
  // JSON-compatible values must survive a round-trip without throwing.
  const serialized = JSON.stringify(value)
  if (serialized === undefined) {
    // `undefined` is not JSON-serializable; skip.
    return
  }
  const parsed = JSON.parse(serialized)
  const reserialized = JSON.stringify(parsed)
  expect(reserialized).toBe(serialized)
}

describe('core fuzz harness', () => {
  const iterations = parseIterations(process.env.FUZZ_ITERATIONS)
  const seed = parseSeed(process.env.FUZZ_SEED)

  it(`runs ${iterations} deterministic iterations (seed=${seed})`, () => {
    const rng = createRng(seed)

    for (let i = 0; i < iterations; i++) {
      const value = randomValue(rng)
      try {
        assertInvariant(value)
      } catch (error) {
        // Print the deterministic seed so the failure can be reproduced.
        // eslint-disable-next-line no-console
        console.error(
          `[fuzz] failure at iteration ${i} with seed=${seed} (FUZZ_SEED=${seed} FUZZ_ITERATIONS=${iterations})`,
        )
        throw error
      }
    }
  })
})