import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { PolicyEngine } from '../policy/engine.js';

describe('PolicyEngine property-based tests', () => {
  it('approving a transaction always updates the spend tracker', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 1, max: 86_400 }),
        (spendAmount, dailyLimit, velocityWindowSeconds) => {
          const engine = new PolicyEngine({
            dailyLimit,
            velocityWindowSeconds,
          });

          const before = engine.getSpendTracker().totalSpent;
          const result = engine.evaluate({
            amount: spendAmount,
            timestamp: Date.now(),
          });

          if (result.approved) {
            const after = engine.getSpendTracker().totalSpent;
            expect(after).toBe(before + spendAmount);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('rejecting a transaction never updates the spend tracker', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 1, max: 86_400 }),
        (spendAmount, dailyLimit, velocityWindowSeconds) => {
          const engine = new PolicyEngine({
            dailyLimit,
            velocityWindowSeconds,
          });

          const before = engine.getSpendTracker().totalSpent;
          const result = engine.evaluate({
            amount: spendAmount,
            timestamp: Date.now(),
          });

          if (!result.approved) {
            const after = engine.getSpendTracker().totalSpent;
            expect(after).toBe(before);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('issuer allowlist evaluation is deterministic and rejects disallowed issuers', () => {
    const issuerArb = fc.string({ minLength: 1, maxLength: 56 }).filter((s) => s.trim().length > 0);

    fc.assert(
      fc.property(
        fc.array(issuerArb, { minLength: 1, maxLength: 5 }),
        issuerArb,
        fc.integer({ min: 1, max: 1_000_000 }),
        (allowlist, issuer, amount) => {
          const engine = new PolicyEngine({
            dailyLimit: 1_000_000,
            velocityWindowSeconds: 86_400,
            allowedIssuers: allowlist,
          });

          const timestamp = Date.now();
          const first = engine.evaluate({ amount, timestamp, issuer });
          const second = engine.evaluate({ amount, timestamp, issuer });

          expect(first.approved).toBe(second.approved);

          if (!allowlist.includes(issuer)) {
            expect(first.approved).toBe(false);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('memo requirement evaluation is deterministic for generated memo values', () => {
    const memoArb = fc.option(fc.string({ maxLength: 28 }), { nil: undefined });

    fc.assert(
      fc.property(
        fc.boolean(),
        memoArb,
        fc.integer({ min: 1, max: 1_000_000 }),
        (requireMemo, memo, amount) => {
          const engine = new PolicyEngine({
            dailyLimit: 1_000_000,
            velocityWindowSeconds: 86_400,
            requireMemo,
          });

          const timestamp = Date.now();
          const first = engine.evaluate({ amount, timestamp, memo });
          const second = engine.evaluate({ amount, timestamp, memo });

          expect(first.approved).toBe(second.approved);

          if (requireMemo && (memo === undefined || memo.trim().length === 0)) {
            expect(first.approved).toBe(false);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
