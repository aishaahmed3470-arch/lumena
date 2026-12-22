import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import type { StellarClient } from "@lumen/core";

const { loggerError } = vi.hoisted(() => ({ loggerError: vi.fn() }));

vi.mock("../logger.js", () => ({
  logger: { error: loggerError, warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import {
  LedgerIngestionWorker,
  type LedgerIngestOpts,
  type LedgerTransactionUpdate,
} from "../ledger/ingest.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface StreamHandlers {
  onmessage: (record: {
    hash: string;
    successful: boolean;
    fee_charged: string;
    ledger: number;
  }) => void;
  onerror: (error: unknown) => void;
}

interface OpenedStream {
  address: string;
  cursor: string;
  handlers: StreamHandlers;
  close: Mock<() => void>;
}

/**
 * Hermetic fake of the Horizon `transactions().forAccount().cursor().stream()`
 * builder chain. Every opened stream is recorded so tests can push messages
 * and errors into it and assert on how it was closed.
 */
function makeHorizon(returnStyle: "function" | "object" = "function") {
  const streams: OpenedStream[] = [];

  const transactions = vi.fn(() => ({
    forAccount: (address: string) => ({
      cursor: (cursor: string) => ({
        stream: (handlers: StreamHandlers) => {
          const close = vi.fn<() => void>();
          streams.push({ address, cursor, handlers, close });
          return returnStyle === "function" ? close : { close };
        },
      }),
    }),
  }));

  const client = { horizon: { transactions } } as unknown as StellarClient;
  return { client, streams, transactions };
}

/** Drains pending promise callbacks without advancing fake timers. */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function record(overrides: Partial<Parameters<StreamHandlers["onmessage"]>[0]> = {}) {
  return {
    hash: "abc123",
    successful: true,
    fee_charged: "100",
    ledger: 4242,
    ...overrides,
  };
}

const WALLET_A = "GWALLETA";
const WALLET_B = "GWALLETB";

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("LedgerIngestionWorker", () => {
  let horizon: ReturnType<typeof makeHorizon>;
  let listWalletAddresses: Mock<() => Promise<string[]>>;
  let updateTransaction: Mock<(update: LedgerTransactionUpdate) => Promise<void>>;
  let worker: LedgerIngestionWorker | undefined;

  function makeWorker(overrides: Partial<LedgerIngestOpts> = {}) {
    worker = new LedgerIngestionWorker({
      client: horizon.client,
      listWalletAddresses,
      updateTransaction,
      ...overrides,
    });
    return worker;
  }

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    horizon = makeHorizon();
    listWalletAddresses = vi.fn(async () => [WALLET_A, WALLET_B]);
    updateTransaction = vi.fn(async (_update: LedgerTransactionUpdate) => undefined);
    worker = undefined;
  });

  afterEach(() => {
    worker?.stop();
    vi.useRealTimers();
  });

  describe("start", () => {
    it("opens one stream per registered wallet starting from the live cursor", async () => {
      makeWorker().start();
      await flush();

      expect(horizon.streams.map((s) => s.address)).toEqual([WALLET_A, WALLET_B]);
      expect(horizon.streams.every((s) => s.cursor === "now")).toBe(true);
    });

    it("is idempotent while running", async () => {
      const w = makeWorker();
      w.start();
      w.start();
      await flush();

      expect(listWalletAddresses).toHaveBeenCalledTimes(1);
      expect(horizon.streams).toHaveLength(2);
    });

    it("opens a single stream when a wallet address is listed twice", async () => {
      listWalletAddresses.mockResolvedValue([WALLET_A, WALLET_A]);
      makeWorker().start();
      await flush();

      expect(horizon.streams).toHaveLength(1);
    });

    it("opens no streams when there are no registered wallets", async () => {
      listWalletAddresses.mockResolvedValue([]);
      makeWorker().start();
      await flush();

      expect(horizon.transactions).not.toHaveBeenCalled();
    });
  });

  describe("periodic refresh", () => {
    it("re-lists wallets on the configured interval and only streams new ones", async () => {
      listWalletAddresses.mockResolvedValueOnce([WALLET_A]);
      makeWorker({ refreshIntervalMs: 1_000 }).start();
      await flush();
      expect(horizon.streams).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(1_000);
      await flush();

      expect(listWalletAddresses).toHaveBeenCalledTimes(2);
      expect(horizon.streams.map((s) => s.address)).toEqual([WALLET_A, WALLET_B]);
    });

    it("defaults the refresh interval to 60 seconds", async () => {
      makeWorker().start();
      await flush();

      await vi.advanceTimersByTimeAsync(59_999);
      expect(listWalletAddresses).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(listWalletAddresses).toHaveBeenCalledTimes(2);
    });

    it("logs and survives a wallet listing failure, retrying on the next tick", async () => {
      const failure = new Error("db unavailable");
      listWalletAddresses.mockRejectedValueOnce(failure);
      makeWorker({ refreshIntervalMs: 1_000 }).start();
      await flush();

      expect(loggerError).toHaveBeenCalledWith(
        { error: failure },
        "Failed to refresh registered wallet streams",
      );
      expect(horizon.streams).toHaveLength(0);

      await vi.advanceTimersByTimeAsync(1_000);
      await flush();

      expect(horizon.streams).toHaveLength(2);
    });

    it("logs and survives a Horizon stream construction failure", async () => {
      horizon.transactions.mockImplementationOnce(() => {
        throw new Error("horizon unreachable");
      });
      makeWorker({ refreshIntervalMs: 1_000 }).start();
      await flush();

      expect(loggerError).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.any(Error) }),
        "Failed to refresh registered wallet streams",
      );

      await vi.advanceTimersByTimeAsync(1_000);
      await flush();

      expect(horizon.streams.map((s) => s.address)).toEqual([WALLET_A, WALLET_B]);
    });
  });

  describe("message handling", () => {
    it("reconciles a successful transaction and notifies onUpdate afterwards", async () => {
      const onUpdate = vi.fn();
      makeWorker({ onUpdate }).start();
      await flush();

      horizon.streams[0].handlers.onmessage(record());
      await flush();

      const expected: LedgerTransactionUpdate = {
        hash: "abc123",
        status: "SUCCESS",
        fee: "100",
        ledger: 4242,
        walletAddress: WALLET_A,
      };
      expect(updateTransaction).toHaveBeenCalledWith(expected);
      expect(onUpdate).toHaveBeenCalledWith(expected);
      expect(updateTransaction.mock.invocationCallOrder[0]).toBeLessThan(
        onUpdate.mock.invocationCallOrder[0],
      );
    });

    it("maps unsuccessful transactions to FAILED", async () => {
      makeWorker().start();
      await flush();

      horizon.streams[1].handlers.onmessage(record({ successful: false, hash: "def456" }));
      await flush();

      expect(updateTransaction).toHaveBeenCalledWith(
        expect.objectContaining({ hash: "def456", status: "FAILED", walletAddress: WALLET_B }),
      );
    });

    it("works without an onUpdate callback", async () => {
      makeWorker().start();
      await flush();

      horizon.streams[0].handlers.onmessage(record());
      await flush();

      expect(updateTransaction).toHaveBeenCalledTimes(1);
      expect(loggerError).not.toHaveBeenCalled();
    });

    it("logs reconciliation failures without notifying onUpdate or closing stream", async () => {
      const failure = new Error("write conflict");
      updateTransaction.mockRejectedValueOnce(failure);
      const onUpdate = vi.fn();
      makeWorker({ onUpdate }).start();
      await flush();

      horizon.streams[0].handlers.onmessage(record());
      await flush();

      expect(loggerError).toHaveBeenCalledWith(
        { error: failure, hash: "abc123" },
        "Failed to reconcile ledger transaction",
      );
      expect(onUpdate).not.toHaveBeenCalled();
      expect(horizon.streams[0].close).not.toHaveBeenCalled();

      // The stream keeps delivering subsequent records.
      horizon.streams[0].handlers.onmessage(record({ hash: "next" }));
      await flush();
      expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ hash: "next" }));
    });

    it("logs failures thrown by onUpdate", async () => {
      const failure = new Error("listener crashed");
      const onUpdate = vi.fn(() => {
        throw failure;
      });
      makeWorker({ onUpdate }).start();
      await flush();

      horizon.streams[0].handlers.onmessage(record());
      await flush();

      expect(loggerError).toHaveBeenCalledWith(
        { error: failure, hash: "abc123" },
        "Failed to reconcile ledger transaction",
      );
    });
  });

  describe("reconnect on stream error", () => {
    it("closes the failed stream and reopens it on the next refresh", async () => {
      makeWorker({ refreshIntervalMs: 1_000 }).start();
      await flush();
      const failed = horizon.streams[0];
      const error = new Error("socket hang up");

      failed.handlers.onerror(error);

      expect(loggerError).toHaveBeenCalledWith(
        { error, address: WALLET_A },
        "Horizon transaction stream failed",
      );
      expect(failed.close).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1_000);
      await flush();

      const reopened = horizon.streams.slice(2);
      expect(reopened.map((s) => s.address)).toEqual([WALLET_A]);
      expect(reopened[0].cursor).toBe("now");
      // The healthy stream for WALLET_B was not duplicated.
      expect(horizon.streams.filter((s) => s.address === WALLET_B)).toHaveLength(1);
    });

    it("ignores late errors from a stream that has already been replaced", async () => {
      makeWorker({ refreshIntervalMs: 1_000 }).start();
      await flush();
      const stale = horizon.streams[0];
      stale.handlers.onerror(new Error("first drop"));
      await vi.advanceTimersByTimeAsync(1_000);
      await flush();
      const replacement = horizon.streams[2];

      stale.handlers.onerror(new Error("late duplicate"));

      expect(stale.close).toHaveBeenCalledTimes(1);
      expect(replacement.close).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1_000);
      await flush();
      expect(horizon.streams).toHaveLength(3);
    });

    it("closes object-style stream handles via close()", async () => {
      horizon = makeHorizon("object");
      makeWorker().start();
      await flush();

      horizon.streams[0].handlers.onerror(new Error("drop"));

      expect(horizon.streams[0].close).toHaveBeenCalledTimes(1);
    });
  });

  describe("stop", () => {
    it("closes every open stream and halts refreshing", async () => {
      const w = makeWorker({ refreshIntervalMs: 1_000 });
      w.start();
      await flush();

      w.stop();

      expect(horizon.streams.every((s) => s.close.mock.calls.length === 1)).toBe(true);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(listWalletAddresses).toHaveBeenCalledTimes(1);
    });

    it("closes object-style stream handles", async () => {
      horizon = makeHorizon("object");
      const w = makeWorker();
      w.start();
      await flush();

      w.stop();

      expect(horizon.streams.map((s) => s.close.mock.calls.length)).toEqual([1, 1]);
    });

    it("does not double-close when a stream errors after stop", async () => {
      const w = makeWorker();
      w.start();
      await flush();
      w.stop();

      horizon.streams[0].handlers.onerror(new Error("late"));

      expect(horizon.streams[0].close).toHaveBeenCalledTimes(1);
    });

    it("opens no streams if stopped while wallets are being listed", async () => {
      let resolveList: (addresses: string[]) => void = () => undefined;
      listWalletAddresses.mockReturnValueOnce(
        new Promise<string[]>((resolve) => {
          resolveList = resolve;
        }),
      );
      const w = makeWorker();
      w.start();

      w.stop();
      resolveList([WALLET_A, WALLET_B]);
      await flush();

      expect(horizon.streams).toHaveLength(0);
    });

    it("is safe to call before start", () => {
      expect(() => makeWorker().stop()).not.toThrow();
    });

    it("can be restarted after stop", async () => {
      const w = makeWorker();
      w.start();
      await flush();
      w.stop();

      w.start();
      await flush();

      expect(listWalletAddresses).toHaveBeenCalledTimes(2);
      expect(horizon.streams).toHaveLength(4);
      expect(horizon.streams.slice(2).every((s) => s.close.mock.calls.length === 0)).toBe(true);
    });
  });
});
