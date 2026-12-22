import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import {
  createSequenceNumberAllocator,
  isTxBadSeqError,
  type RedisLike,
  type RedlockLike,
} from "../sequence/allocator.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ACCOUNT = "GACCOUNT";
const COUNTER_KEY = `lumen:seq:counter:${ACCOUNT}`;
const LOCK_KEY = `lumen:seq:lock:${ACCOUNT}`;
const RESERVATION_KEY = /^lumen:seq:reservation:GACCOUNT:[0-9a-f-]{36}$/;

/**
 * Hermetic in-memory stand-in for ioredis. `eval` emulates the allocator's
 * rollback Lua script: delete the reservation and DECR the counter only when
 * the reservation is still the most recently issued sequence.
 */
function makeFakeRedis() {
  const store = new Map<string, string>();

  const redis = {
    incr: vi.fn(async (key: string): Promise<number> => {
      const next = Number(store.get(key) ?? "0") + 1;
      store.set(key, String(next));
      return next;
    }),
    get: vi.fn(async (key: string): Promise<string | null> => store.get(key) ?? null),
    set: vi.fn(
      async (
        key: string,
        value: string,
        ..._args: Array<string | number>
      ): Promise<"OK" | null> => {
        store.set(key, value);
        return "OK";
      },
    ),
    del: vi.fn(async (...keys: string[]): Promise<number> => {
      let removed = 0;
      for (const key of keys) if (store.delete(key)) removed += 1;
      return removed;
    }),
    eval: vi.fn(
      async (
        _script: string,
        _numKeys: number,
        ...args: Array<string | number>
      ): Promise<unknown> => {
        const [reservationKey, counterKey] = args.map(String);
        const reservation = store.get(reservationKey);
        if (reservation === undefined) return 0;
        store.delete(reservationKey);
        const current = Number(store.get(counterKey) ?? "0");
        if (current === Number(reservation)) {
          store.set(counterKey, String(current - 1));
          return 1;
        }
        return 0;
      },
    ),
  };

  return { redis, store };
}

function makeRedlock() {
  const release = vi.fn(async () => undefined);
  const redlock = {
    acquire: vi.fn(async (_resources: string[], _ttl: number) => ({ release })),
  };
  return { redlock, release };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function badSeq(): Error {
  return Object.assign(new Error("transaction failed"), {
    response: { data: { extras: { result_codes: { transaction: "txBAD_SEQ" } } } },
  });
}

// ---------------------------------------------------------------------------
// isTxBadSeqError
// ---------------------------------------------------------------------------

describe("isTxBadSeqError", () => {
  it.each([undefined, null, 0, "", false])("returns false for falsy value %j", (value) => {
    expect(isTxBadSeqError(value)).toBe(false);
  });

  it("detects the txBAD_SEQ error code", () => {
    expect(isTxBadSeqError({ code: "txBAD_SEQ" })).toBe(true);
  });

  it("detects the Horizon result_codes.transaction shape", () => {
    expect(isTxBadSeqError(badSeq())).toBe(true);
  });

  it.each([
    "txBAD_SEQ",
    "submission failed: txBAD_SEQ",
    "tx_bad_seq",
    "bad seq",
    "BAD-SEQ",
    "badseq",
  ])(
    "detects bad-sequence message %j",
    (message) => {
      expect(isTxBadSeqError(message)).toBe(true);
      expect(isTxBadSeqError(new Error(message))).toBe(true);
    },
  );

  it.each([
    new Error("tx_insufficient_fee"),
    { code: "txFAILED" },
    { message: 42 },
    { response: { data: { extras: { result_codes: { transaction: "txFAILED" } } } } },
    { response: { data: {} } },
    "timeout",
    123,
  ])("returns false for unrelated error %#", (error) => {
    expect(isTxBadSeqError(error)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// createSequenceNumberAllocator
// ---------------------------------------------------------------------------

describe("createSequenceNumberAllocator", () => {
  it("uses the in-memory allocator when called without options", async () => {
    const allocator = createSequenceNumberAllocator();

    const reservation = await allocator.reserve(ACCOUNT);

    expect(reservation.sequence).toBe(1);
  });

  it("uses the in-memory allocator when redis is null", async () => {
    const allocator = createSequenceNumberAllocator({ redis: null });

    expect((await allocator.reserve(ACCOUNT)).sequence).toBe(1);
  });

  it("uses the Redis allocator when a client is supplied", async () => {
    const { redis } = makeFakeRedis();
    const allocator = createSequenceNumberAllocator({ redis });

    await allocator.reserve(ACCOUNT);

    expect(redis.incr).toHaveBeenCalledWith(COUNTER_KEY);
  });
});

// ---------------------------------------------------------------------------
// Shared contract for both backends
// ---------------------------------------------------------------------------

type Backend = {
  name: string;
  make: (opts?: {
    maxRetries?: number;
    baseBackoffMs?: number;
    maxBackoffMs?: number;
    sleep?: (ms: number) => Promise<void>;
  }) => ReturnType<typeof createSequenceNumberAllocator>;
};

const backends: Backend[] = [
  { name: "in-memory", make: (opts = {}) => createSequenceNumberAllocator(opts) },
  {
    name: "redis",
    make: (opts = {}) => createSequenceNumberAllocator({ ...opts, redis: makeFakeRedis().redis }),
  },
];

describe.each(backends)("$name allocator", ({ make }) => {
  let sleep: Mock<(ms: number) => Promise<void>>;

  beforeEach(() => {
    vi.resetAllMocks();
    sleep = vi.fn(async (_ms: number) => undefined);
    // Remove jitter so backoff delays are exact.
    vi.spyOn(Math, "random").mockReturnValue(0);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("reserve", () => {
    it("hands out consecutive sequences per account", async () => {
      const allocator = make();

      const seqs = [
        (await allocator.reserve(ACCOUNT)).sequence,
        (await allocator.reserve(ACCOUNT)).sequence,
        (await allocator.reserve(ACCOUNT)).sequence,
      ];

      expect(seqs).toEqual([1, 2, 3]);
    });

    it("tracks accounts independently", async () => {
      const allocator = make();

      await allocator.reserve("GA");
      await allocator.reserve("GA");

      expect((await allocator.reserve("GB")).sequence).toBe(1);
    });

    it("never assigns duplicate sequences under concurrency", async () => {
      const allocator = make();

      const reservations = await Promise.all(
        Array.from({ length: 40 }, () => allocator.reserve(ACCOUNT)),
      );

      const sequences = reservations.map((r) => r.sequence).sort((a, b) => a - b);
      expect(sequences).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
      expect(new Set(reservations.map((r) => r.reservationId)).size).toBe(40);
    });

    it("returns reservation metadata", async () => {
      const reservation = await make().reserve(ACCOUNT);

      expect(reservation.account).toBe(ACCOUNT);
      expect(reservation.reservationId).toMatch(/^[0-9a-f-]{36}$/);
    });
  });

  describe("rollback", () => {
    it("returns the latest sequence to the pool", async () => {
      const allocator = make();
      const reservation = await allocator.reserve(ACCOUNT);

      await reservation.rollback();

      expect((await allocator.reserve(ACCOUNT)).sequence).toBe(reservation.sequence);
    });

    it("does not rewind past a newer reservation", async () => {
      const allocator = make();
      const first = await allocator.reserve(ACCOUNT);
      await allocator.reserve(ACCOUNT);

      await first.rollback();

      expect((await allocator.reserve(ACCOUNT)).sequence).toBe(3);
    });

    it("is idempotent through the reservation handle", async () => {
      const allocator = make();
      const first = await allocator.reserve(ACCOUNT);
      await first.rollback();
      const second = await allocator.reserve(ACCOUNT); // re-issues sequence 1

      await first.rollback();
      await allocator.rollback(ACCOUNT, first.reservationId);

      expect(second.sequence).toBe(1);
      expect((await allocator.reserve(ACCOUNT)).sequence).toBe(2);
    });

    it("is a no-op after commit", async () => {
      const allocator = make();
      const reservation = await allocator.reserve(ACCOUNT);

      await reservation.commit();
      await reservation.rollback();
      await allocator.rollback(ACCOUNT, reservation.reservationId);

      expect((await allocator.reserve(ACCOUNT)).sequence).toBe(2);
    });

    it("ignores unknown reservation ids", async () => {
      const allocator = make();
      await allocator.reserve(ACCOUNT);

      await allocator.rollback(ACCOUNT, "00000000-0000-0000-0000-000000000000");

      expect((await allocator.reserve(ACCOUNT)).sequence).toBe(2);
    });

    it("ignores a reservation id presented for the wrong account", async () => {
      const allocator = make();
      const reservation = await allocator.reserve(ACCOUNT);

      await allocator.rollback("GOTHER", reservation.reservationId);

      expect((await allocator.reserve(ACCOUNT)).sequence).toBe(2);
    });
  });

  describe("commit", () => {
    it("is idempotent and keeps the sequence consumed", async () => {
      const allocator = make();
      const reservation = await allocator.reserve(ACCOUNT);

      await reservation.commit();
      await reservation.commit();

      expect((await allocator.reserve(ACCOUNT)).sequence).toBe(2);
    });
  });

  describe("withSequence", () => {
    it("runs fn with the reserved sequence and commits on success", async () => {
      const allocator = make({ sleep });
      const fn = vi.fn(async (sequence: number) => `tx-${sequence}`);

      await expect(allocator.withSequence(ACCOUNT, fn)).resolves.toBe("tx-1");

      expect(fn).toHaveBeenCalledWith(1);
      expect(sleep).not.toHaveBeenCalled();
      expect((await allocator.reserve(ACCOUNT)).sequence).toBe(2);
    });

    it("rolls back and rethrows non-txBAD_SEQ errors without retrying", async () => {
      const allocator = make({ sleep });
      const fn = vi.fn(async () => {
        throw new Error("tx_insufficient_balance");
      });

      await expect(allocator.withSequence(ACCOUNT, fn)).rejects.toThrow("tx_insufficient_balance");

      expect(fn).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
      expect((await allocator.reserve(ACCOUNT)).sequence).toBe(1);
    });

    it("recovers from txBAD_SEQ by retrying with a fresh reservation", async () => {
      const allocator = make({ sleep, baseBackoffMs: 10 });
      const fn = vi
        .fn(async (sequence: number) => `tx-${sequence}`)
        .mockRejectedValueOnce(badSeq())
        .mockRejectedValueOnce({ code: "txBAD_SEQ" });

      await expect(allocator.withSequence(ACCOUNT, fn)).resolves.toBe("tx-1");

      expect(fn).toHaveBeenCalledTimes(3);
      // Each failed reservation is rolled back, so the same sequence is retried.
      expect(fn.mock.calls.map(([seq]) => seq)).toEqual([1, 1, 1]);
      expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([10, 20]);
    });

    it("caps exponential backoff at maxBackoffMs", async () => {
      const allocator = make({ sleep, baseBackoffMs: 100, maxBackoffMs: 250, maxRetries: 3 });
      const fn = vi.fn(async () => {
        throw badSeq();
      });

      await expect(allocator.withSequence(ACCOUNT, fn)).rejects.toThrow("transaction failed");

      expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([100, 200, 250]);
    });

    it("adds jitter bounded by baseBackoffMs", async () => {
      vi.spyOn(Math, "random").mockReturnValue(0.5);
      const allocator = make({ sleep, baseBackoffMs: 10, maxRetries: 1 });
      const fn = vi.fn(async () => "ok").mockRejectedValueOnce(badSeq());

      await allocator.withSequence(ACCOUNT, fn);

      expect(sleep).toHaveBeenCalledWith(15);
    });

    it("gives up after maxRetries and surfaces the last txBAD_SEQ error", async () => {
      const allocator = make({ sleep, maxRetries: 2 });
      const errors = [badSeq(), badSeq(), badSeq()];
      let call = 0;
      const fn = vi.fn(async () => {
        throw errors[call++];
      });

      await expect(allocator.withSequence(ACCOUNT, fn)).rejects.toBe(errors[2]);

      expect(fn).toHaveBeenCalledTimes(3);
      expect(sleep).toHaveBeenCalledTimes(2);
      // No reservation leaks: the pool is back where it started.
      expect((await allocator.reserve(ACCOUNT)).sequence).toBe(1);
    });

    it("does not retry when maxRetries is 0", async () => {
      const allocator = make({ sleep, maxRetries: 0 });
      const fn = vi.fn(async () => {
        throw badSeq();
      });

      await expect(allocator.withSequence(ACCOUNT, fn)).rejects.toThrow();

      expect(fn).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    });

    it("defaults to 8 retries", async () => {
      const allocator = make({ sleep });
      const fn = vi.fn(async () => {
        throw badSeq();
      });

      await expect(allocator.withSequence(ACCOUNT, fn)).rejects.toThrow();

      expect(fn).toHaveBeenCalledTimes(9);
    });

    it("falls back to a real timer when no sleep is injected", async () => {
      vi.useFakeTimers();
      try {
        const allocator = make({ baseBackoffMs: 50 });
        const fn = vi.fn(async () => "ok").mockRejectedValueOnce(badSeq());

        const pending = allocator.withSequence(ACCOUNT, fn);
        await flushMicrotasks();
        await vi.advanceTimersByTimeAsync(49);
        expect(fn).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);

        await expect(pending).resolves.toBe("ok");
        expect(fn).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

// ---------------------------------------------------------------------------
// Redis-specific behaviour
// ---------------------------------------------------------------------------

describe("Redis allocator", () => {
  let fake: ReturnType<typeof makeFakeRedis>;

  beforeEach(() => {
    vi.resetAllMocks();
    fake = makeFakeRedis();
  });

  it("stores each reservation with a PX TTL defaulting to 30s", async () => {
    const allocator = createSequenceNumberAllocator({ redis: fake.redis });

    await allocator.reserve(ACCOUNT);

    expect(fake.redis.set).toHaveBeenCalledWith(
      expect.stringMatching(RESERVATION_KEY),
      "1",
      "PX",
      30_000,
    );
  });

  it("honours a custom reservation TTL", async () => {
    const allocator = createSequenceNumberAllocator({ redis: fake.redis, reservationTtlMs: 5_000 });

    await allocator.reserve(ACCOUNT);

    expect(fake.redis.set).toHaveBeenCalledWith(expect.any(String), "1", "PX", 5_000);
  });

  it("deletes the reservation key on commit", async () => {
    const allocator = createSequenceNumberAllocator({ redis: fake.redis });
    const reservation = await allocator.reserve(ACCOUNT);

    await reservation.commit();

    expect(fake.redis.del).toHaveBeenCalledWith(expect.stringMatching(RESERVATION_KEY));
    expect([...fake.store.keys()]).toEqual([COUNTER_KEY]);
  });

  it("swallows del failures on commit", async () => {
    fake.redis.del.mockRejectedValueOnce(new Error("redis down"));
    const allocator = createSequenceNumberAllocator({ redis: fake.redis });
    const reservation = await allocator.reserve(ACCOUNT);

    await expect(reservation.commit()).resolves.toBeUndefined();
  });

  it("invokes the atomic rollback script with the reservation and counter keys", async () => {
    const allocator = createSequenceNumberAllocator({ redis: fake.redis });
    const reservation = await allocator.reserve(ACCOUNT);

    await reservation.rollback();

    expect(fake.redis.eval).toHaveBeenCalledWith(
      expect.stringContaining("DECR"),
      2,
      expect.stringMatching(RESERVATION_KEY),
      COUNTER_KEY,
    );
    expect(fake.store.get(COUNTER_KEY)).toBe("0");
  });

  it("treats rollback as best-effort when the script fails", async () => {
    fake.redis.eval.mockRejectedValueOnce(new Error("NOSCRIPT"));
    const allocator = createSequenceNumberAllocator({ redis: fake.redis });
    const reservation = await allocator.reserve(ACCOUNT);

    await expect(reservation.rollback()).resolves.toBeUndefined();
  });

  it("propagates INCR failures from reserve", async () => {
    fake.redis.incr.mockRejectedValueOnce(new Error("redis down"));
    const allocator = createSequenceNumberAllocator({ redis: fake.redis });

    await expect(allocator.reserve(ACCOUNT)).rejects.toThrow("redis down");
  });

  describe("with redlock", () => {
    it("acquires a per-account lock around the reservation and releases it", async () => {
      const { redlock, release } = makeRedlock();
      const allocator = createSequenceNumberAllocator({
        redis: fake.redis,
        redlock: redlock as RedlockLike,
        reservationTtlMs: 30_000,
      });

      await allocator.reserve(ACCOUNT);

      expect(redlock.acquire).toHaveBeenCalledWith([LOCK_KEY], 30_000);
      expect(release).toHaveBeenCalledTimes(1);
      expect(redlock.acquire.mock.invocationCallOrder[0]).toBeLessThan(
        fake.redis.incr.mock.invocationCallOrder[0],
      );
      expect(fake.redis.set.mock.invocationCallOrder[0]).toBeLessThan(
        release.mock.invocationCallOrder[0],
      );
    });

    it("holds the lock for at least one second", async () => {
      const { redlock } = makeRedlock();
      const allocator = createSequenceNumberAllocator({
        redis: fake.redis,
        redlock,
        reservationTtlMs: 200,
      });

      await allocator.reserve(ACCOUNT);

      expect(redlock.acquire).toHaveBeenCalledWith([LOCK_KEY], 1_000);
    });

    it("releases the lock even when the reservation fails", async () => {
      const { redlock, release } = makeRedlock();
      fake.redis.incr.mockRejectedValueOnce(new Error("redis down"));
      const allocator = createSequenceNumberAllocator({ redis: fake.redis, redlock });

      await expect(allocator.reserve(ACCOUNT)).rejects.toThrow("redis down");
      expect(release).toHaveBeenCalledTimes(1);
    });

    it("ignores lock release failures", async () => {
      const { redlock, release } = makeRedlock();
      release.mockRejectedValueOnce(new Error("lock expired"));
      const allocator = createSequenceNumberAllocator({ redis: fake.redis, redlock });

      await expect(allocator.reserve(ACCOUNT)).resolves.toMatchObject({ sequence: 1 });
    });

    it("does not touch Redis when the lock cannot be acquired", async () => {
      const { redlock } = makeRedlock();
      redlock.acquire.mockRejectedValueOnce(new Error("lock contention"));
      const allocator = createSequenceNumberAllocator({ redis: fake.redis, redlock });

      await expect(allocator.reserve(ACCOUNT)).rejects.toThrow("lock contention");
      expect(fake.redis.incr).not.toHaveBeenCalled();
    });
  });

  it("accepts any structurally compatible client", () => {
    const client: RedisLike = fake.redis;
    expect(() => createSequenceNumberAllocator({ redis: client })).not.toThrow();
  });
});
