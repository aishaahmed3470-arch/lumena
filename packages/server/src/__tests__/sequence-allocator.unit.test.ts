import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  SequenceAllocator,
  deriveSequenceAllocatorKey,
  validateSequenceIdentifier,
  type SequenceAllocatorRedis,
} from "../fee-sponsor/sequence-allocator.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Hermetic in-memory Redis fake. Time is driven by `advance()` rather than the
 * wall clock so TTL expiry is fully deterministic. Every method is a spy so
 * tests can assert on the exact commands issued.
 */
function makeFakeRedis() {
  const store = new Map<string, string>();
  const expiries = new Map<string, number>();
  let now = 0;

  const expire = (key: string) => {
    const exp = expiries.get(key);
    if (exp !== undefined && exp <= now) {
      store.delete(key);
      expiries.delete(key);
    }
  };

  const redis = {
    incr: vi.fn(async (key: string): Promise<number> => {
      expire(key);
      const next = Number(store.get(key) ?? "0") + 1;
      store.set(key, String(next));
      return next;
    }),
    set: vi.fn(
      async (
        key: string,
        value: string,
        opts?: { NX?: boolean; PX?: number },
      ): Promise<"OK" | null> => {
        expire(key);
        if (opts?.NX && store.has(key)) return null;
        store.set(key, value);
        if (opts?.PX) expiries.set(key, now + opts.PX);
        else expiries.delete(key);
        return "OK";
      },
    ),
    get: vi.fn(async (key: string): Promise<string | null> => {
      expire(key);
      return store.get(key) ?? null;
    }),
    del: vi.fn(async (key: string): Promise<number> => {
      expire(key);
      const had = store.delete(key);
      expiries.delete(key);
      return had ? 1 : 0;
    }),
    // Emulates COMPARE_AND_DELETE_SCRIPT: DEL KEYS[1] only if it equals ARGV[1].
    eval: vi.fn(async (_script: string, _numKeys: number, ...args: string[]) => {
      const [key, expected] = args;
      expire(key);
      if (store.get(key) === expected) {
        store.delete(key);
        expiries.delete(key);
        return 1;
      }
      return 0;
    }),
  };

  return {
    redis,
    store,
    advance(ms: number) {
      now += ms;
    },
  };
}

const KEY = "seq:GSPONSOR";
const TTL_MS = 1_000;

function makeAllocator(
  redis: SequenceAllocatorRedis,
  overrides: Partial<ConstructorParameters<typeof SequenceAllocator>[0]> = {},
) {
  return new SequenceAllocator({
    redis,
    key: KEY,
    startSequence: "100",
    reservationTtlMs: TTL_MS,
    ...overrides,
  });
}

// ---------------------------------------------------------------------------
// validateSequenceIdentifier
// ---------------------------------------------------------------------------

describe("validateSequenceIdentifier", () => {
  it("returns valid identifiers unchanged", () => {
    expect(validateSequenceIdentifier("network", "testnet")).toBe("testnet");
    expect(validateSequenceIdentifier("account", "GABC.def_1-2:3")).toBe("GABC.def_1-2:3");
  });

  it("rejects empty strings", () => {
    expect(() => validateSequenceIdentifier("network", "")).toThrow(
      "Invalid network: value must be a non-empty string",
    );
  });

  it("rejects non-string values", () => {
    expect(() =>
      validateSequenceIdentifier("workload", 42 as unknown as string),
    ).toThrow("Invalid workload: value must be a non-empty string");
  });

  it.each(["has space", "slash/inside", "pipe|token", "tab\tchar", "ünicode"])(
    "rejects identifier with disallowed characters: %j",
    (value) => {
      expect(() => validateSequenceIdentifier("account", value)).toThrow(/Invalid account/);
    },
  );
});

// ---------------------------------------------------------------------------
// deriveSequenceAllocatorKey
// ---------------------------------------------------------------------------

describe("deriveSequenceAllocatorKey", () => {
  it("returns the base key unchanged when no scope is supplied", () => {
    expect(deriveSequenceAllocatorKey("seq")).toBe("seq");
    expect(deriveSequenceAllocatorKey("seq", {})).toBe("seq");
  });

  it("appends each supplied scope segment in network, workload, account order", () => {
    expect(deriveSequenceAllocatorKey("seq", { network: "testnet" })).toBe("seq:testnet");
    expect(deriveSequenceAllocatorKey("seq", { workload: "payments" })).toBe("seq:payments");
    expect(deriveSequenceAllocatorKey("seq", { account: "GABC" })).toBe("seq:GABC");
    expect(
      deriveSequenceAllocatorKey("seq", {
        account: "GABC",
        workload: "payments",
        network: "testnet",
      }),
    ).toBe("seq:testnet:payments:GABC");
  });

  it("throws when a scope segment is invalid", () => {
    expect(() => deriveSequenceAllocatorKey("seq", { network: "" })).toThrow(/Invalid network/);
    expect(() => deriveSequenceAllocatorKey("seq", { workload: "a b" })).toThrow(
      /Invalid workload/,
    );
    expect(() => deriveSequenceAllocatorKey("seq", { account: "x/y" })).toThrow(
      /Invalid account/,
    );
  });
});

// ---------------------------------------------------------------------------
// SequenceAllocator
// ---------------------------------------------------------------------------

describe("SequenceAllocator", () => {
  let fake: ReturnType<typeof makeFakeRedis>;

  beforeEach(() => {
    vi.resetAllMocks();
    fake = makeFakeRedis();
  });

  describe("constructor", () => {
    it("namespaces every key under the derived scope", async () => {
      const allocator = makeAllocator(fake.redis, {
        network: "testnet",
        workload: "payments",
        account: "GSPONSOR",
      });

      await allocator.reserve();

      const scoped = `${KEY}:testnet:payments:GSPONSOR`;
      expect(fake.redis.incr).toHaveBeenCalledWith(`${scoped}:seq`);
      for (const key of fake.store.keys()) {
        expect(key.startsWith(`${scoped}:`)).toBe(true);
      }
    });

    it("rejects an invalid default account", () => {
      expect(() => makeAllocator(fake.redis, { account: "bad account" })).toThrow(
        /Invalid account/,
      );
    });

    it("rejects a non-numeric start sequence", () => {
      expect(() => makeAllocator(fake.redis, { startSequence: "abc" })).toThrow();
    });
  });

  describe("reserve", () => {
    it("hands out consecutive sequence numbers starting at startSequence", async () => {
      const allocator = makeAllocator(fake.redis);

      const a = await allocator.reserve("GACC");
      const b = await allocator.reserve("GACC");
      const c = await allocator.reserve("GACC");

      expect([a.sequence, b.sequence, c.sequence]).toEqual(["100", "101", "102"]);
      expect(a.token).toBe("1|GACC");
      expect(await allocator.pendingReservations()).toBe(3);
    });

    it("records the reservation atomically with NX and the configured TTL", async () => {
      const allocator = makeAllocator(fake.redis);

      await allocator.reserve("GACC");

      expect(fake.redis.set).toHaveBeenCalledWith(`${KEY}:res:1`, "GACC", {
        NX: true,
        PX: TTL_MS,
      });
      expect(fake.store.get(`${KEY}:claimed:1`)).toBe("1");
      expect(fake.store.get(`${KEY}:reserved`)).toBe("1");
    });

    it("never assigns the same sequence twice under concurrent reservations", async () => {
      const allocator = makeAllocator(fake.redis);

      const reservations = await Promise.all(
        Array.from({ length: 50 }, () => allocator.reserve("GACC")),
      );

      const sequences = reservations.map((r) => r.sequence);
      expect(new Set(sequences).size).toBe(50);
      expect(sequences.map(Number).sort((x, y) => x - y)).toEqual(
        Array.from({ length: 50 }, (_, i) => 100 + i),
      );
      expect(await allocator.pendingReservations()).toBe(50);
    });

    it("keeps concurrent allocators sharing one Redis from colliding", async () => {
      const replicaA = makeAllocator(fake.redis);
      const replicaB = makeAllocator(fake.redis);

      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          (i % 2 === 0 ? replicaA : replicaB).reserve("GACC"),
        ),
      );

      expect(new Set(results.map((r) => r.sequence)).size).toBe(20);
    });

    it("skips slots already held by another worker", async () => {
      const allocator = makeAllocator(fake.redis);
      // Another replica holds slot 1.
      fake.store.set(`${KEY}:res:1`, "GOTHER");

      const reservation = await allocator.reserve("GACC");

      expect(reservation.sequence).toBe("101");
      expect(reservation.token).toBe("2|GACC");
      expect(fake.store.get(`${KEY}:res:1`)).toBe("GOTHER");
    });

    it("throws after maxAttempts when every candidate slot is held", async () => {
      fake.redis.set.mockResolvedValue(null);
      const allocator = makeAllocator(fake.redis, { maxAttempts: 3 });

      await expect(allocator.reserve("GACC")).rejects.toThrow(
        "Unable to reserve a sequence number: 3 candidate slots are already held",
      );
      expect(fake.redis.incr).toHaveBeenCalledTimes(3);
      expect(await allocator.pendingReservations()).toBe(0);
    });

    it("defaults maxAttempts to 64", async () => {
      fake.redis.set.mockResolvedValue(null);
      const allocator = makeAllocator(fake.redis);

      await expect(allocator.reserve("GACC")).rejects.toThrow(/64 candidate slots/);
      expect(fake.redis.incr).toHaveBeenCalledTimes(64);
    });

    it("uses the configured default account when none is passed", async () => {
      const allocator = makeAllocator(fake.redis, { account: "GSPONSOR" });

      const reservation = await allocator.reserve();

      expect(reservation.token).toBe("1|GSPONSOR");
    });

    it("allows an empty owner when no default account is configured", async () => {
      const allocator = makeAllocator(fake.redis);

      const reservation = await allocator.reserve();

      expect(reservation.token).toBe("1|");
      expect(fake.store.get(`${KEY}:res:1`)).toBe("");
    });

    it("rejects an invalid account before touching Redis", async () => {
      const allocator = makeAllocator(fake.redis);

      await expect(allocator.reserve("bad account")).rejects.toThrow(/Invalid account/);
      expect(fake.redis.incr).not.toHaveBeenCalled();
    });

    it("preserves precision for sequence numbers beyond Number.MAX_SAFE_INTEGER", async () => {
      const allocator = makeAllocator(fake.redis, { startSequence: "9007199254740993" });

      const a = await allocator.reserve("GACC");
      const b = await allocator.reserve("GACC");

      expect(a.sequence).toBe("9007199254740993");
      expect(b.sequence).toBe("9007199254740994");
    });

    it("propagates Redis failures", async () => {
      fake.redis.incr.mockRejectedValueOnce(new Error("redis down"));
      const allocator = makeAllocator(fake.redis);

      await expect(allocator.reserve("GACC")).rejects.toThrow("redis down");
    });
  });

  describe("release", () => {
    it("frees the reservation and stops counting it as pending", async () => {
      const allocator = makeAllocator(fake.redis);
      const { token } = await allocator.reserve("GACC");

      await allocator.release(token);

      expect(fake.store.has(`${KEY}:res:1`)).toBe(false);
      expect(fake.store.has(`${KEY}:claimed:1`)).toBe(false);
      expect(await allocator.pendingReservations()).toBe(0);
    });

    it("is idempotent", async () => {
      const allocator = makeAllocator(fake.redis);
      const { token } = await allocator.reserve("GACC");

      await allocator.release(token);
      await allocator.release(token);

      expect(fake.store.get(`${KEY}:released`)).toBe("1");
      expect(await allocator.pendingReservations()).toBe(0);
    });

    it("does not stall subsequent callers after a failed submission", async () => {
      const allocator = makeAllocator(fake.redis, { maxAttempts: 2 });
      const failed = await allocator.reserve("GACC");

      await allocator.release(failed.token);
      const next = await allocator.reserve("GACC");

      expect(next.sequence).not.toBe(failed.sequence);
      expect(await allocator.pendingReservations()).toBe(1);
    });

    it("does not delete a slot that has been re-issued to another owner", async () => {
      const allocator = makeAllocator(fake.redis);
      const { token } = await allocator.reserve("GACC");
      // Simulate TTL expiry followed by the slot being re-claimed elsewhere.
      fake.store.set(`${KEY}:res:1`, "GOTHER");

      await allocator.release(token);

      expect(fake.store.get(`${KEY}:res:1`)).toBe("GOTHER");
      expect(fake.redis.del).not.toHaveBeenCalled();
      expect(await allocator.pendingReservations()).toBe(1);
    });

    it.each(["no-separator", "0|GACC", "-1|GACC", "abc|GACC", "1.5|GACC", ""])(
      "ignores malformed token %j without contacting Redis",
      async (token) => {
        const allocator = makeAllocator(fake.redis);

        await allocator.release(token);

        expect(fake.redis.eval).not.toHaveBeenCalled();
      },
    );
  });

  describe("commit", () => {
    it("retires the slot and clears the pending reservation", async () => {
      const allocator = makeAllocator(fake.redis);
      const { token } = await allocator.reserve("GACC");

      await allocator.commit(token);

      expect(fake.store.get(`${KEY}:used:1`)).toBe("1");
      expect(fake.store.has(`${KEY}:res:1`)).toBe(false);
      expect(fake.store.has(`${KEY}:claimed:1`)).toBe(false);
      expect(await allocator.pendingReservations()).toBe(0);
    });

    it("is a no-op for an already released reservation", async () => {
      const allocator = makeAllocator(fake.redis);
      const { token } = await allocator.reserve("GACC");
      await allocator.release(token);

      await allocator.commit(token);

      expect(fake.store.has(`${KEY}:used:1`)).toBe(false);
      expect(fake.store.get(`${KEY}:released`)).toBe("1");
    });

    it("ignores malformed tokens", async () => {
      const allocator = makeAllocator(fake.redis);

      await allocator.commit("garbage");

      expect(fake.redis.eval).not.toHaveBeenCalled();
    });
  });

  describe("rollback (txBAD_SEQ recovery)", () => {
    it("releases the reservation for a specific account and sequence", async () => {
      const allocator = makeAllocator(fake.redis);
      const reservation = await allocator.reserve("GACC");

      await allocator.rollback("GACC", reservation.sequence);

      expect(fake.store.has(`${KEY}:res:1`)).toBe(false);
      expect(await allocator.pendingReservations()).toBe(0);
    });

    it("lets a caller re-reserve after a tx_bad_seq submission failure", async () => {
      const allocator = makeAllocator(fake.redis);
      const submit = vi
        .fn<(sequence: string) => Promise<string>>()
        .mockRejectedValueOnce(Object.assign(new Error("tx_bad_seq"), { code: "tx_bad_seq" }))
        .mockResolvedValueOnce("hash");

      const first = await allocator.reserve("GACC");
      await expect(submit(first.sequence)).rejects.toThrow("tx_bad_seq");
      await allocator.rollback("GACC", first.sequence);

      const second = await allocator.reserve("GACC");
      await expect(submit(second.sequence)).resolves.toBe("hash");
      await allocator.commit(second.token);

      expect(await allocator.pendingReservations()).toBe(0);
    });

    it("does not release a reservation owned by a different account", async () => {
      const allocator = makeAllocator(fake.redis);
      const reservation = await allocator.reserve("GACC");

      await allocator.rollback("GOTHER", reservation.sequence);

      expect(fake.store.get(`${KEY}:res:1`)).toBe("GACC");
      expect(await allocator.pendingReservations()).toBe(1);
    });

    it.each(["not-a-number", "99", "0", "-5"])(
      "ignores sequence %j that maps to no slot",
      async (sequence) => {
        const allocator = makeAllocator(fake.redis);

        await allocator.rollback("GACC", sequence);

        expect(fake.redis.eval).not.toHaveBeenCalled();
      },
    );

    it("rejects an invalid account", async () => {
      const allocator = makeAllocator(fake.redis);

      await expect(allocator.rollback("bad account", "100")).rejects.toThrow(
        /Invalid account/,
      );
    });

    it("accepts the empty owner used when no default account is configured", async () => {
      const allocator = makeAllocator(fake.redis);
      const reservation = await allocator.reserve();

      await allocator.rollback("", reservation.sequence);

      expect(await allocator.pendingReservations()).toBe(0);
    });
  });

  describe("pendingReservations", () => {
    it("is zero for an empty allocator", async () => {
      expect(await makeAllocator(fake.redis).pendingReservations()).toBe(0);
    });

    it("never goes negative when counters are out of step", async () => {
      fake.store.set(`${KEY}:reserved`, "2");
      fake.store.set(`${KEY}:released`, "5");

      expect(await makeAllocator(fake.redis).pendingReservations()).toBe(0);
    });
  });

  describe("rollbackExpired", () => {
    it("does nothing when no slot has ever been allocated", async () => {
      const allocator = makeAllocator(fake.redis);

      await allocator.rollbackExpired();

      expect(fake.redis.get).toHaveBeenCalledTimes(1);
      expect(fake.redis.set).not.toHaveBeenCalled();
    });

    it("does nothing when the slot counter is corrupt", async () => {
      fake.store.set(`${KEY}:seq`, "not-a-number");
      const allocator = makeAllocator(fake.redis);

      await allocator.rollbackExpired();

      expect(fake.redis.del).not.toHaveBeenCalled();
    });

    it("leaves live reservations untouched", async () => {
      const allocator = makeAllocator(fake.redis);
      await allocator.reserve("GACC");

      await allocator.rollbackExpired();

      expect(fake.store.get(`${KEY}:claimed:1`)).toBe("1");
      expect(fake.store.get(`${KEY}:seq`)).toBe("1");
      expect(await allocator.pendingReservations()).toBe(1);
    });

    it("reclaims an expired highest slot and hands its sequence out again", async () => {
      const allocator = makeAllocator(fake.redis);
      const crashed = await allocator.reserve("GACC");
      fake.advance(TTL_MS);

      await allocator.rollbackExpired();

      expect(fake.store.has(`${KEY}:claimed:1`)).toBe(false);
      expect(fake.store.get(`${KEY}:seq`)).toBe("0");
      expect(await allocator.pendingReservations()).toBe(0);

      const next = await allocator.reserve("GACC");
      expect(next.sequence).toBe(crashed.sequence);
    });

    it("does not rewind the counter past a slot that is still held", async () => {
      const allocator = makeAllocator(fake.redis);
      await allocator.reserve("GACC"); // slot 1, will expire
      fake.advance(TTL_MS);
      await allocator.reserve("GACC"); // slot 2, still live

      await allocator.rollbackExpired();

      expect(fake.store.has(`${KEY}:claimed:1`)).toBe(false);
      expect(fake.store.get(`${KEY}:seq`)).toBe("2");
      expect(await allocator.pendingReservations()).toBe(1);

      const next = await allocator.reserve("GACC");
      expect(next.sequence).toBe("102");
    });

    it("never reclaims committed or released slots", async () => {
      const allocator = makeAllocator(fake.redis);
      const committed = await allocator.reserve("GACC");
      const released = await allocator.reserve("GACC");
      await allocator.commit(committed.token);
      await allocator.release(released.token);
      fake.advance(TTL_MS);

      await allocator.rollbackExpired();

      expect(fake.store.get(`${KEY}:released`)).toBe("2");
      expect(fake.store.get(`${KEY}:seq`)).toBe("2");
      expect(await allocator.pendingReservations()).toBe(0);
    });
  });
});
