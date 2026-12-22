import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  Account,
  Asset,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import {
  FeeEstimator,
  MAX_INNER_OPERATIONS,
  MAX_OPERATIONS,
  TransactionValidationError,
  buildDynamicFeeBump,
  estimateFeeBumpBid,
  validateFeeBumpInvariants,
  validateOperationCount,
  type FeePercentiles,
  type HorizonFeeStats,
} from "../stellar/fees.js";

function percentiles(base: number): FeePercentiles {
  return {
    min: base, p10: base + 10, p20: base + 20, p30: base + 30, p40: base + 40,
    p50: base + 50, p60: base + 60, p70: base + 70, p80: base + 80,
    p90: base + 90, p95: base + 95, p99: base + 99, max: base + 200,
  };
}

function stats(overrides: Partial<HorizonFeeStats> = {}): HorizonFeeStats {
  return {
    lastLedger: 1,
    lastLedgerBaseFee: 100,
    ledgerCapacityUsage: 0.1,
    feeCharged: percentiles(100),
    maxFee: percentiles(100),
    ...overrides,
  };
}

function rawFeeStats(capacity = "0.1", base = 100) {
  const block = Object.fromEntries(
    Object.entries(percentiles(base)).map(([k, v]) => [k, String(v)]),
  );
  return {
    last_ledger: "123",
    last_ledger_base_fee: "100",
    ledger_capacity_usage: capacity,
    fee_charged: block,
    max_fee: block,
  };
}

function mockServer(raw: unknown) {
  const server = new Horizon.Server("https://horizon.example.com");
  (server as any).feeStats = vi.fn().mockResolvedValue(raw);
  return server;
}

function innerTx(ops = 1, network = Networks.TESTNET) {
  const source = Keypair.random();
  const builder = new TransactionBuilder(new Account(source.publicKey(), "1"), {
    fee: "100",
    networkPassphrase: network,
  });
  for (let i = 0; i < ops; i++) {
    builder.addOperation(
      Operation.payment({
        destination: Keypair.random().publicKey(),
        asset: Asset.native(),
        amount: "1",
      }),
    );
  }
  const tx = builder.setTimeout(30).build();
  tx.sign(source);
  return tx;
}

describe("stellar/fees", () => {
  describe("validateOperationCount", () => {
    it("accepts counts within range", () => {
      expect(() => validateOperationCount(1)).not.toThrow();
      expect(() => validateOperationCount(MAX_OPERATIONS)).not.toThrow();
    });

    it.each([0, -1, 1.5, NaN])("rejects invalid count %s", (n) => {
      try {
        validateOperationCount(n);
        throw new Error("should throw");
      } catch (e) {
        expect(e).toBeInstanceOf(TransactionValidationError);
        expect((e as TransactionValidationError).code).toBe("INVALID_OPERATION_COUNT");
      }
    });

    it("rejects counts above max", () => {
      expect(() => validateOperationCount(6, 5)).toThrow(/exceeds maximum of 5/);
    });

    it("exposes inner op limit", () => {
      expect(MAX_INNER_OPERATIONS).toBe(MAX_OPERATIONS - 1);
    });
  });

  describe("FeeEstimator", () => {
    it("parses Horizon fee_stats", async () => {
      const est = new FeeEstimator({ horizon: mockServer(rawFeeStats("0.75")) });
      const s = await est.fetchFeeStats();
      expect(s.lastLedger).toBe(123);
      expect(s.lastLedgerBaseFee).toBe(100);
      expect(s.ledgerCapacityUsage).toBe(0.75);
      expect(s.feeCharged.p90).toBe(190);
    });

    it("defaults missing/empty fee stats to zero", async () => {
      const est = new FeeEstimator({ horizon: mockServer({ last_ledger_base_fee: "100" }) });
      const s = await est.fetchFeeStats();
      expect(s.ledgerCapacityUsage).toBe(0);
      expect(s.feeCharged.p99).toBe(0);
      expect(s.maxFee.max).toBe(0);
      const e = est.computeEstimate(s);
      expect(e.recommendedFeeStroops).toBe(100);
    });

    it("accepts a horizon URL string", () => {
      expect(() => new FeeEstimator({ horizon: "https://horizon.example.com" })).not.toThrow();
    });

    it("uses min(target, p50) when not surging", async () => {
      const est = new FeeEstimator({ horizon: mockServer(rawFeeStats("0.1")) });
      const e = await est.estimate();
      expect(e.isSurge).toBe(false);
      expect(e.recommendedFeeStroops).toBe(150);
    });

    it("uses a lower configured target below p50", () => {
      const est = new FeeEstimator({ horizon: mockServer({}), targetPercentile: "p10" });
      expect(est.computeEstimate(stats()).recommendedFeeStroops).toBe(110);
    });

    it("uses target percentile during surge", () => {
      const est = new FeeEstimator({ horizon: mockServer({}), targetPercentile: "p99" });
      const e = est.computeEstimate(stats({ ledgerCapacityUsage: 0.9 }));
      expect(e.isSurge).toBe(true);
      expect(e.recommendedFeeStroops).toBe(199);
    });

    it("respects custom surge threshold", () => {
      const est = new FeeEstimator({ horizon: mockServer({}), surgeThreshold: 0.05 });
      expect(est.computeEstimate(stats()).isSurge).toBe(true);
    });

    it("never goes below the last ledger base fee", () => {
      const est = new FeeEstimator({ horizon: mockServer({}) });
      const e = est.computeEstimate(stats({ lastLedgerBaseFee: 5000 }));
      expect(e.recommendedFeeStroops).toBe(5000);
    });

    it("caps at maxFeeStroops", () => {
      const est = new FeeEstimator({ horizon: mockServer({}), maxFeeStroops: 120 });
      const e = est.computeEstimate(stats({ ledgerCapacityUsage: 1 }));
      expect(e.recommendedFeeStroops).toBe(120);
      expect(e.appliedCapStroops).toBe(120);
    });

    it("propagates Horizon errors", async () => {
      const server = new Horizon.Server("https://horizon.example.com");
      (server as any).feeStats = vi.fn().mockRejectedValue(new Error("down"));
      await expect(new FeeEstimator({ horizon: server }).estimate()).rejects.toThrow("down");
    });
  });

  describe("estimateFeeBumpBid", () => {
    it("returns percentile bid without surge", () => {
      const r = estimateFeeBumpBid(stats());
      expect(r).toMatchObject({ bidStroops: 190, isSurge: false, multiplierApplied: 1, percentileUsed: "p90" });
    });

    it("applies surge multiplier", () => {
      const r = estimateFeeBumpBid(stats({ ledgerCapacityUsage: 0.8 }), { surgeMultiplier: 2 });
      expect(r.isSurge).toBe(true);
      expect(r.rawBidStroops).toBe(380);
      expect(r.bidStroops).toBe(380);
    });

    it("rounds fractional bids up", () => {
      const r = estimateFeeBumpBid(stats({ ledgerCapacityUsage: 1 }), { percentile: "min", surgeMultiplier: 1.005 });
      expect(r.bidStroops).toBe(101);
    });

    it("applies floor and cap", () => {
      expect(estimateFeeBumpBid(stats(), { floorStroops: 1000 }).bidStroops).toBe(1000);
      expect(
        estimateFeeBumpBid(stats({ ledgerCapacityUsage: 1 }), { surgeMultiplier: 10, capStroops: 500 }).bidStroops,
      ).toBe(500);
    });

    it("uses base fee when percentile is lower", () => {
      const r = estimateFeeBumpBid(stats({ lastLedgerBaseFee: 300 }), { percentile: "p10" });
      expect(r.bidStroops).toBe(300);
    });

    it("rejects invalid stats object", () => {
      expect(() => estimateFeeBumpBid(null as any)).toThrow(TypeError);
    });

    it.each([
      [{ percentile: "p33" as any }, /Invalid percentile/],
      [{ surgeMultiplier: 0.5 }, /surgeMultiplier/],
      [{ surgeMultiplier: Infinity }, /surgeMultiplier/],
      [{ surgeThreshold: 1.5 }, /surgeThreshold/],
      [{ surgeThreshold: -0.1 }, /surgeThreshold/],
      [{ floorStroops: -1 }, /floorStroops/],
      [{ capStroops: -1 }, /capStroops/],
      [{ floorStroops: 10, capStroops: 5 }, /capStroops must be >= floorStroops/],
    ])("rejects invalid option %o", (opts, msg) => {
      expect(() => estimateFeeBumpBid(stats(), opts)).toThrow(msg);
    });

    it("rejects invalid stats values", () => {
      expect(() => estimateFeeBumpBid(stats({ ledgerCapacityUsage: NaN }))).toThrow(/ledgerCapacityUsage/);
      expect(() => estimateFeeBumpBid(stats({ lastLedgerBaseFee: -1 }))).toThrow(/lastLedgerBaseFee/);
      expect(() => estimateFeeBumpBid(stats({ feeCharged: undefined as any }))).toThrow(/feeCharged\.p90/);
    });
  });

  describe("validateFeeBumpInvariants", () => {
    const feePayerKeypair = Keypair.random();
    const base = () => ({ feePayerKeypair, innerTransaction: innerTx(), networkPassphrase: Networks.TESTNET });

    it("accepts valid options", () => {
      expect(() => validateFeeBumpInvariants(base())).not.toThrow();
      expect(() => validateFeeBumpInvariants({ ...base(), innerOperationCount: 1 })).not.toThrow();
    });

    const code = (fn: () => void) => {
      try { fn(); } catch (e) { return (e as TransactionValidationError).code; }
      return undefined;
    };

    it("rejects bad inputs with specific codes", () => {
      expect(code(() => validateFeeBumpInvariants(null as any))).toBe("INVALID_INNER_TRANSACTION");
      expect(code(() => validateFeeBumpInvariants({ ...base(), feePayerKeypair: {} as any }))).toBe("INVALID_FEE_PAYER");
      expect(code(() => validateFeeBumpInvariants({ ...base(), innerTransaction: {} as any }))).toBe("INVALID_INNER_TRANSACTION");
      expect(code(() => validateFeeBumpInvariants({ ...base(), networkPassphrase: "" }))).toBe("NETWORK_PASSPHRASE_MISMATCH");
      expect(code(() => validateFeeBumpInvariants({ ...base(), networkPassphrase: Networks.PUBLIC }))).toBe("NETWORK_PASSPHRASE_MISMATCH");
      expect(code(() => validateFeeBumpInvariants({ ...base(), innerOperationCount: 0 }))).toBe("INVALID_OPERATION_COUNT");
      expect(code(() => validateFeeBumpInvariants({ ...base(), innerOperationCount: 2 }))).toBe("INVALID_OPERATION_COUNT");
    });
  });

  describe("buildDynamicFeeBump", () => {
    let feePayerKeypair: Keypair;
    beforeEach(() => {
      feePayerKeypair = Keypair.random();
    });

    const opts = (extra: Record<string, unknown> = {}, capacity = "0.1") => ({
      feePayerKeypair,
      innerTransaction: innerTx(2),
      networkPassphrase: Networks.TESTNET,
      estimatorOptions: { horizon: mockServer(rawFeeStats(capacity)) },
      ...extra,
    });

    it("builds and signs a fee bump with fee * (ops + 1)", async () => {
      const fb = await buildDynamicFeeBump(opts());
      expect(fb.fee).toBe(String(150 * 3));
      expect(fb.feeSource).toBe(feePayerKeypair.publicKey());
      expect(fb.signatures).toHaveLength(1);
    });

    it("enforces maxTotalFeeStroops", async () => {
      await expect(buildDynamicFeeBump(opts({ maxTotalFeeStroops: 100 }))).rejects.toThrow(/exceeds maxTotalFeeStroops/);
    });

    it("enforces minTotalFeeStroops", async () => {
      await expect(buildDynamicFeeBump(opts({ minTotalFeeStroops: 10_000 }))).rejects.toThrow(/below minTotalFeeStroops/);
    });

    it("rejects invalid fee bounds", async () => {
      await expect(buildDynamicFeeBump(opts({ minTotalFeeStroops: -1 }))).rejects.toThrow(/minTotalFeeStroops must be/);
      await expect(buildDynamicFeeBump(opts({ maxTotalFeeStroops: NaN }))).rejects.toThrow(/maxTotalFeeStroops must be/);
      await expect(
        buildDynamicFeeBump(opts({ minTotalFeeStroops: 500, maxTotalFeeStroops: 100 })),
      ).rejects.toThrow(/maxTotalFeeStroops must be >= minTotalFeeStroops/);
    });

    it("validates before hitting the network", async () => {
      const o = opts({ networkPassphrase: Networks.PUBLIC });
      await expect(buildDynamicFeeBump(o)).rejects.toBeInstanceOf(TransactionValidationError);
      expect((o.estimatorOptions.horizon as any).feeStats).not.toHaveBeenCalled();
    });
  });
});
