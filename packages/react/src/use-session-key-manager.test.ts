import { renderHook, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock("./use-session-key", () => ({ useSessionKey: () => mocks.state }));

import { useSessionKeyManager } from "./use-session-key-manager.js";

const NOW = new Date("2026-01-01T00:00:00Z").getTime();

describe("useSessionKeyManager", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    mocks.state = {};
  });
  afterEach(() => vi.useRealTimers());

  it("normalizes a list of raw session keys", () => {
    mocks.state = {
      sessionKeys: [
        { publicKey: "GA", expiresAt: NOW / 1000 + 10, limit: "100", spent: 30 },
        { address: "GB", expiration: BigInt(NOW + 5000), spendingLimit: 10n, spentAmount: "20" },
        { signer: "", expiresAt: 0 },
        { signer: "GC", expiresAt: "bad", limit: "not-a-number" },
      ],
    };
    const { result } = renderHook(() => useSessionKeyManager("GW"));
    const [a, b, c] = result.current.sessionKeys;
    expect(result.current.sessionKeys).toHaveLength(3);
    expect(a).toMatchObject({ publicKey: "GA", limit: 100n, spent: 30n, remaining: 70n, ttlSeconds: 10 });
    expect(b).toMatchObject({ publicKey: "GB", remaining: 0n, ttlSeconds: 5 });
    expect(c).toMatchObject({ publicKey: "GC", expiresAt: 0, limit: 0n, ttlSeconds: 0 });
  });

  it("wraps a single session key and ticks the countdown", () => {
    mocks.state = { sessionKey: { publicKey: "GA", expiresAt: NOW + 3000 } };
    const { result } = renderHook(() => useSessionKeyManager("GW", { tickIntervalMs: 1000 }));
    expect(result.current.sessionKeys[0].ttlSeconds).toBe(3);
    act(() => vi.advanceTimersByTime(2000));
    expect(result.current.sessionKeys[0].ttlSeconds).toBe(1);
    act(() => vi.advanceTimersByTime(2000));
    expect(result.current.sessionKeys[0].ttlSeconds).toBe(0);
  });

  it("exposes loading and normalized errors", () => {
    mocks.state = { isLoading: true, error: "oops" };
    const { result } = renderHook(() => useSessionKeyManager("GW"));
    expect(result.current.isLoading).toBe(true);
    expect(result.current.error?.message).toBe("oops");
    expect(result.current.sessionKeys).toEqual([]);
  });

  it("revokes via set-options, co-sign and submit", async () => {
    const refresh = vi.fn();
    mocks.state = { refresh };
    const client = {
      buildSetOptionsTransaction: vi.fn().mockResolvedValue("tx"),
      coSign: vi.fn().mockResolvedValue("signed"),
      submit: vi.fn().mockResolvedValue(undefined),
    };
    const onRevoked = vi.fn();
    const { result } = renderHook(() => useSessionKeyManager("GW", { client, onRevoked }));
    await act(() => result.current.revoke("GA"));
    expect(client.buildSetOptionsTransaction).toHaveBeenCalledWith({ walletId: "GW", signerToRemove: "GA" });
    expect(client.submit).toHaveBeenCalledWith("signed");
    expect(refresh).toHaveBeenCalled();
    expect(onRevoked).toHaveBeenCalledWith("GA");
    expect(result.current.isRevoking).toBe(false);
  });

  it("falls back to remove-delegation using the session key client", async () => {
    const client = { buildRemoveDelegationTransaction: vi.fn().mockResolvedValue("tx") };
    mocks.state = { client };
    const { result } = renderHook(() => useSessionKeyManager("GW"));
    await act(() => result.current.revoke("GA"));
    expect(client.buildRemoveDelegationTransaction).toHaveBeenCalledWith({ walletId: "GW", sessionKey: "GA" });
  });

  it("validates revoke inputs", async () => {
    const { result } = renderHook(() => useSessionKeyManager("GW"));
    await expect(result.current.revoke("")).rejects.toThrow(/required/);
    await expect(result.current.revoke("GA")).rejects.toThrow(/No Lumen client/);
  });

  it("reports unsupported clients and revoke errors", async () => {
    const onRevokeError = vi.fn();
    const { result } = renderHook(() => useSessionKeyManager("GW", { client: {}, onRevokeError }));
    await act(async () => {
      await expect(result.current.revoke("GA")).rejects.toThrow(/does not support/);
    });
    expect(result.current.revokeError?.message).toMatch(/does not support/);
    expect(onRevokeError).toHaveBeenCalledWith("GA", expect.any(Error));
  });
});
