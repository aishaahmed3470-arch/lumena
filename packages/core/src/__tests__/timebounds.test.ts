import { afterEach, describe, expect, it, vi } from "vitest";
import type { Transaction } from "@stellar/stellar-sdk";
import { buildTimeBounds, validateTimeBounds } from "../stellar/timebounds.js";

const NOW = 1_700_000_000;
const tx = (minTime?: number, maxTime?: number) =>
  ({
    timeBounds:
      minTime === undefined ? undefined : { minTime: String(minTime), maxTime: String(maxTime) },
  }) as unknown as Transaction;

describe("stellar/timebounds", () => {
  afterEach(() => vi.useRealTimers());

  describe("buildTimeBounds", () => {
    it("builds a window from now", () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW * 1000);
      expect(buildTimeBounds(60)).toEqual({ minTime: String(NOW), maxTime: String(NOW + 60) });
    });

    it("applies minTime offset", () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW * 1000);
      expect(buildTimeBounds(30, 10)).toEqual({ minTime: String(NOW + 10), maxTime: String(NOW + 40) });
    });

    it("clamps negative minTime to 0", () => {
      vi.useFakeTimers();
      vi.setSystemTime(5000);
      expect(buildTimeBounds(10, -100)).toEqual({ minTime: "0", maxTime: "10" });
    });
  });

  describe("validateTimeBounds", () => {
    it("rejects missing timebounds unless allowed", () => {
      expect(validateTimeBounds(tx(), { now: NOW })).toMatchObject({ valid: false, reason: expect.stringMatching(/no TimeBounds/) });
      expect(validateTimeBounds(tx(), { now: NOW, allowUnbounded: true })).toEqual({ valid: true });
    });

    it("rejects maxTime 0 unless allowed", () => {
      expect(validateTimeBounds(tx(0, 0), { now: NOW }).reason).toMatch(/maxTime is 0/);
      expect(validateTimeBounds(tx(0, 0), { now: NOW, allowUnbounded: true })).toEqual({ valid: true, minTime: 0, maxTime: 0 });
    });

    it("rejects expired transactions (maxTime == now)", () => {
      const r = validateTimeBounds(tx(0, NOW), { now: NOW });
      expect(r.valid).toBe(false);
      expect(r.reason).toMatch(/expired/);
    });

    it("accepts maxTime just after now", () => {
      expect(validateTimeBounds(tx(0, NOW + 1), { now: NOW }).valid).toBe(true);
    });

    it("accepts minTime up to 5 minutes ahead, rejects beyond", () => {
      expect(validateTimeBounds(tx(NOW + 300, NOW + 600), { now: NOW }).valid).toBe(true);
      expect(validateTimeBounds(tx(NOW + 301, NOW + 600), { now: NOW }).reason).toMatch(/5 minutes/);
    });

    it("enforces max window from minTime", () => {
      expect(validateTimeBounds(tx(NOW, NOW + 100), { now: NOW, maxWindowSeconds: 100 }).valid).toBe(true);
      expect(validateTimeBounds(tx(NOW, NOW + 101), { now: NOW, maxWindowSeconds: 100 }).reason).toMatch(/exceeds maximum/);
    });

    it("measures window from now when minTime is 0", () => {
      expect(validateTimeBounds(tx(0, NOW + 50), { now: NOW, maxWindowSeconds: 60 }).valid).toBe(true);
      expect(validateTimeBounds(tx(0, NOW + 61), { now: NOW, maxWindowSeconds: 60 }).valid).toBe(false);
    });

    it("ignores non-positive maxWindowSeconds", () => {
      expect(validateTimeBounds(tx(0, NOW + 10_000), { now: NOW, maxWindowSeconds: 0 }).valid).toBe(true);
    });

    it("defaults now to the current clock", () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW * 1000);
      expect(validateTimeBounds(tx(0, NOW + 10)).valid).toBe(true);
      expect(validateTimeBounds(tx(0, NOW - 1)).valid).toBe(false);
    });
  });
});
