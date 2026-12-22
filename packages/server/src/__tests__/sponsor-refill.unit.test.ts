import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import {
  SponsorRefillService,
  type SponsorRefillIdempotencyRepository,
  type SponsorRefillOpts,
  type SponsorRefillRecord,
} from "../fee-sponsor/refill.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const NOW = new Date("2026-01-01T00:00:00.000Z").getTime();

function makeRepo(seed: SponsorRefillRecord[] = []) {
  const records = [...seed];
  const repo = {
    findByIdempotencyKey: vi.fn(async (key: string) =>
      records.find((r) => r.idempotencyKey === key),
    ),
    findByFingerprint: vi.fn(async (fingerprint: string) =>
      records.find((r) => r.fingerprint === fingerprint),
    ),
    record: vi.fn(async (entry: SponsorRefillRecord) => {
      records.push(entry);
    }),
  } satisfies SponsorRefillIdempotencyRepository;
  return { repo, records };
}

function deferred() {
  let resolve: () => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("SponsorRefillService", () => {
  let transfer: Mock<(amountXlm: number) => Promise<void>>;

  function makeService(overrides: Partial<SponsorRefillOpts> = {}) {
    return new SponsorRefillService({
      targetBalanceXlm: 500,
      transfer,
      ...overrides,
    });
  }

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    transfer = vi.fn(async (_amountXlm: number) => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("threshold checks", () => {
    it("skips when the balance is above the threshold", async () => {
      const result = await makeService().refill({ balanceXlm: 150, thresholdXlm: 100 });

      expect(result).toEqual({ status: "skipped", reason: "above-threshold" });
      expect(transfer).not.toHaveBeenCalled();
    });

    it("skips when the balance is exactly at the threshold", async () => {
      const result = await makeService().refill({ balanceXlm: 100, thresholdXlm: 100 });

      expect(result).toEqual({ status: "skipped", reason: "above-threshold" });
      expect(transfer).not.toHaveBeenCalled();
    });

    it("tops up to the target balance when below the threshold", async () => {
      const result = await makeService().refill({ balanceXlm: 99.5, thresholdXlm: 100 });

      expect(result).toEqual({
        status: "transferred",
        amountXlm: 400.5,
        idempotencyKey: undefined,
      });
      expect(transfer).toHaveBeenCalledWith(400.5);
    });

    it("tops up from an empty sponsor account", async () => {
      await makeService().refill({ balanceXlm: 0, thresholdXlm: 100 });

      expect(transfer).toHaveBeenCalledWith(500);
    });

    it("skips with zero-amount when the target is not above the current balance", async () => {
      const service = makeService({ targetBalanceXlm: 50 });

      expect(await service.refill({ balanceXlm: 80, thresholdXlm: 100 })).toEqual({
        status: "skipped",
        reason: "zero-amount",
      });
      expect(await service.refill({ balanceXlm: 50, thresholdXlm: 100 })).toEqual({
        status: "skipped",
        reason: "zero-amount",
      });
      expect(transfer).not.toHaveBeenCalled();
    });
  });

  describe("refillIfLow", () => {
    it("returns true when a transfer is performed", async () => {
      await expect(makeService().refillIfLow(10, 100)).resolves.toBe(true);
    });

    it("returns false for skipped outcomes", async () => {
      await expect(makeService().refillIfLow(200, 100)).resolves.toBe(false);
    });

    it("propagates transfer failures", async () => {
      transfer.mockRejectedValueOnce(new Error("treasury offline"));

      await expect(makeService().refillIfLow(10, 100)).rejects.toThrow("treasury offline");
    });
  });

  describe("cooldown", () => {
    it("applies the default 5 minute cooldown between transfers", async () => {
      const service = makeService();
      await service.refill({ balanceXlm: 10, thresholdXlm: 100 });

      vi.advanceTimersByTime(299_999);
      expect(await service.refill({ balanceXlm: 10, thresholdXlm: 100 })).toEqual({
        status: "skipped",
        reason: "cooldown",
      });

      vi.advanceTimersByTime(1);
      expect(await service.refill({ balanceXlm: 10, thresholdXlm: 100 })).toMatchObject({
        status: "transferred",
      });
      expect(transfer).toHaveBeenCalledTimes(2);
    });

    it("honours a custom cooldown", async () => {
      const service = makeService({ cooldownMs: 1_000 });
      await service.refill({ balanceXlm: 10, thresholdXlm: 100 });

      vi.advanceTimersByTime(999);
      expect((await service.refill({ balanceXlm: 10, thresholdXlm: 100 })).status).toBe("skipped");

      vi.advanceTimersByTime(1);
      expect((await service.refill({ balanceXlm: 10, thresholdXlm: 100 })).status).toBe(
        "transferred",
      );
    });

    it("allows back-to-back transfers when the cooldown is 0", async () => {
      const service = makeService({ cooldownMs: 0 });

      await service.refill({ balanceXlm: 10, thresholdXlm: 100 });
      await service.refill({ balanceXlm: 10, thresholdXlm: 100 });

      expect(transfer).toHaveBeenCalledTimes(2);
    });

    it("checks the threshold before the cooldown", async () => {
      const service = makeService();
      await service.refill({ balanceXlm: 10, thresholdXlm: 100 });

      expect(await service.refill({ balanceXlm: 500, thresholdXlm: 100 })).toEqual({
        status: "skipped",
        reason: "above-threshold",
      });
    });
  });

  describe("in-progress guard", () => {
    it("rejects overlapping refills while a transfer is in flight", async () => {
      const pending = deferred();
      transfer.mockReturnValueOnce(pending.promise);
      const service = makeService({ cooldownMs: 0 });

      const first = service.refill({ balanceXlm: 10, thresholdXlm: 100 });
      const second = await service.refill({ balanceXlm: 10, thresholdXlm: 100 });

      expect(second).toEqual({ status: "skipped", reason: "in-progress" });

      pending.resolve();
      await expect(first).resolves.toMatchObject({ status: "transferred" });
      expect(transfer).toHaveBeenCalledTimes(1);
    });

    it("clears the guard once the transfer settles", async () => {
      const pending = deferred();
      transfer.mockReturnValueOnce(pending.promise);
      const service = makeService({ cooldownMs: 0 });

      const first = service.refill({ balanceXlm: 10, thresholdXlm: 100 });
      pending.resolve();
      await first;

      expect((await service.refill({ balanceXlm: 10, thresholdXlm: 100 })).status).toBe(
        "transferred",
      );
    });
  });

  describe("failure handling", () => {
    it("propagates an insufficient-funds rejection from the treasury transfer", async () => {
      const underfunded = Object.assign(new Error("op_underfunded"), {
        response: { data: { extras: { result_codes: { operations: ["op_underfunded"] } } } },
      });
      transfer.mockRejectedValueOnce(underfunded);

      await expect(makeService().refill({ balanceXlm: 10, thresholdXlm: 100 })).rejects.toBe(
        underfunded,
      );
    });

    it("does not start the cooldown or keep the guard set after a failed transfer", async () => {
      transfer.mockRejectedValueOnce(new Error("submission timeout"));
      const service = makeService();

      await expect(service.refill({ balanceXlm: 10, thresholdXlm: 100 })).rejects.toThrow(
        "submission timeout",
      );

      // Immediate retry is allowed: neither in-progress nor cooldown applies.
      expect((await service.refill({ balanceXlm: 10, thresholdXlm: 100 })).status).toBe(
        "transferred",
      );
      expect(transfer).toHaveBeenCalledTimes(2);
    });

    it("does not record idempotency state for a failed transfer so the key can retry", async () => {
      const { repo } = makeRepo();
      transfer.mockRejectedValueOnce(new Error("submission timeout"));
      const service = makeService({ idempotency: repo });
      const request = { balanceXlm: 10, thresholdXlm: 100, idempotencyKey: "refill-1" };

      await expect(service.refill(request)).rejects.toThrow();
      expect(repo.record).not.toHaveBeenCalled();

      expect(await service.refill(request)).toEqual({
        status: "transferred",
        amountXlm: 490,
        idempotencyKey: "refill-1",
      });
    });

    it("propagates idempotency lookup failures without transferring", async () => {
      const { repo } = makeRepo();
      repo.findByIdempotencyKey.mockRejectedValueOnce(new Error("db unavailable"));
      const service = makeService({ idempotency: repo });

      await expect(
        service.refill({ balanceXlm: 10, thresholdXlm: 100, idempotencyKey: "k" }),
      ).rejects.toThrow("db unavailable");
      expect(transfer).not.toHaveBeenCalled();

      // The in-progress guard was never taken.
      expect(
        (await service.refill({ balanceXlm: 10, thresholdXlm: 100, idempotencyKey: "k" })).status,
      ).toBe("transferred");
    });

    it("surfaces a record failure after the transfer and still releases the guard", async () => {
      const { repo } = makeRepo();
      repo.record.mockRejectedValueOnce(new Error("db write failed"));
      const service = makeService({ idempotency: repo, cooldownMs: 1_000 });

      await expect(
        service.refill({ balanceXlm: 10, thresholdXlm: 100, idempotencyKey: "k" }),
      ).rejects.toThrow("db write failed");
      expect(transfer).toHaveBeenCalledTimes(1);

      // The transfer went through, so the cooldown is active (not in-progress).
      expect(await service.refill({ balanceXlm: 10, thresholdXlm: 100 })).toEqual({
        status: "skipped",
        reason: "cooldown",
      });
    });
  });

  describe("idempotency with a repository", () => {
    it("records the transfer with key, fingerprint and timestamp", async () => {
      const { repo } = makeRepo();
      const service = makeService({ idempotency: repo });

      await service.refill({
        balanceXlm: 10,
        thresholdXlm: 100,
        idempotencyKey: "refill-1",
        fingerprint: "fp-1",
      });

      expect(repo.record).toHaveBeenCalledWith({
        idempotencyKey: "refill-1",
        fingerprint: "fp-1",
        amountXlm: 490,
        recordedAt: NOW,
      });
    });

    it("stores empty strings for an omitted key or fingerprint", async () => {
      const { repo } = makeRepo();
      const service = makeService({ idempotency: repo, cooldownMs: 0 });

      await service.refill({ balanceXlm: 10, thresholdXlm: 100, fingerprint: "fp-only" });
      await service.refill({ balanceXlm: 10, thresholdXlm: 100, idempotencyKey: "key-only" });

      expect(repo.record.mock.calls.map(([entry]) => entry)).toEqual([
        expect.objectContaining({ idempotencyKey: "", fingerprint: "fp-only" }),
        expect.objectContaining({ idempotencyKey: "key-only", fingerprint: "" }),
      ]);
    });

    it("does not touch the repository when neither key nor fingerprint is supplied", async () => {
      const { repo } = makeRepo();

      await makeService({ idempotency: repo }).refill({ balanceXlm: 10, thresholdXlm: 100 });

      expect(repo.findByIdempotencyKey).not.toHaveBeenCalled();
      expect(repo.findByFingerprint).not.toHaveBeenCalled();
      expect(repo.record).not.toHaveBeenCalled();
    });

    it("replays a previously recorded idempotency key without transferring", async () => {
      const { repo } = makeRepo([
        { idempotencyKey: "refill-1", fingerprint: "fp-1", amountXlm: 321, recordedAt: 1 },
      ]);
      const service = makeService({ idempotency: repo });

      const result = await service.refill({
        balanceXlm: 10,
        thresholdXlm: 100,
        idempotencyKey: "refill-1",
        fingerprint: "fp-1",
      });

      expect(result).toEqual({ status: "replayed", amountXlm: 321, idempotencyKey: "refill-1" });
      expect(repo.findByFingerprint).not.toHaveBeenCalled();
      expect(transfer).not.toHaveBeenCalled();
    });

    it("reports a duplicate when the fingerprint was recorded under a different key", async () => {
      const { repo } = makeRepo([
        { idempotencyKey: "refill-1", fingerprint: "fp-1", amountXlm: 321, recordedAt: 1 },
      ]);
      const service = makeService({ idempotency: repo });

      const result = await service.refill({
        balanceXlm: 10,
        thresholdXlm: 100,
        idempotencyKey: "refill-2",
        fingerprint: "fp-1",
      });

      expect(result).toEqual({ status: "duplicate", amountXlm: 321, idempotencyKey: "refill-2" });
      expect(transfer).not.toHaveBeenCalled();
    });

    it("reports a duplicate for a fingerprint-only request", async () => {
      const { repo } = makeRepo([
        { idempotencyKey: "", fingerprint: "fp-1", amountXlm: 7, recordedAt: 1 },
      ]);

      const result = await makeService({ idempotency: repo }).refill({
        balanceXlm: 10,
        thresholdXlm: 100,
        fingerprint: "fp-1",
      });

      expect(result).toEqual({ status: "duplicate", amountXlm: 7, idempotencyKey: undefined });
    });

    it("evaluates the cooldown and in-progress guards before any repository lookup", async () => {
      const { repo } = makeRepo();
      const service = makeService({ idempotency: repo });
      await service.refill({ balanceXlm: 10, thresholdXlm: 100 });

      const result = await service.refill({
        balanceXlm: 10,
        thresholdXlm: 100,
        idempotencyKey: "k",
        fingerprint: "fp",
      });

      expect(result).toEqual({ status: "skipped", reason: "cooldown" });
      expect(repo.findByIdempotencyKey).not.toHaveBeenCalled();
      expect(repo.findByFingerprint).not.toHaveBeenCalled();
    });
  });

  describe("idempotency without a repository (in-memory fallback)", () => {
    it("replays a key that was already transferred", async () => {
      const service = makeService({ cooldownMs: 0 });
      const request = { balanceXlm: 10, thresholdXlm: 100, idempotencyKey: "refill-1" };

      expect((await service.refill(request)).status).toBe("transferred");
      expect(await service.refill({ ...request, balanceXlm: 20 })).toEqual({
        status: "replayed",
        amountXlm: 490,
        idempotencyKey: "refill-1",
      });
      expect(transfer).toHaveBeenCalledTimes(1);
    });

    it("detects a duplicate fingerprint under a new key", async () => {
      const service = makeService({ cooldownMs: 0 });

      await service.refill({
        balanceXlm: 10,
        thresholdXlm: 100,
        idempotencyKey: "a",
        fingerprint: "fp",
      });
      const result = await service.refill({
        balanceXlm: 10,
        thresholdXlm: 100,
        idempotencyKey: "b",
        fingerprint: "fp",
      });

      expect(result).toEqual({ status: "duplicate", amountXlm: 490, idempotencyKey: "b" });
      expect(transfer).toHaveBeenCalledTimes(1);
    });

    it("does not index empty keys or fingerprints", async () => {
      const service = makeService({ cooldownMs: 0 });

      await service.refill({ balanceXlm: 10, thresholdXlm: 100, fingerprint: "fp-only" });
      const keyed = await service.refill({ balanceXlm: 10, thresholdXlm: 100, idempotencyKey: "" });

      expect(keyed.status).toBe("transferred");
      expect(transfer).toHaveBeenCalledTimes(2);
    });

    it("keeps idempotency state per service instance", async () => {
      const request = { balanceXlm: 10, thresholdXlm: 100, idempotencyKey: "refill-1" };

      await makeService().refill(request);
      const other = await makeService().refill(request);

      expect(other.status).toBe("transferred");
    });
  });
});
