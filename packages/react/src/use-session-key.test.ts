import { renderHook, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  client: {} as Record<string, ReturnType<typeof vi.fn>>,
  isMounted: true,
}));
vi.mock("./context.js", () => ({ useLumen: () => mocks }));

import { useSessionKey } from "./use-session-key.js";

describe("useSessionKey", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    mocks.isMounted = true;
    mocks.client = {
      createSessionKey: vi.fn((duration: number) => ({
        keypair: {},
        publicKey: "GSESSION",
        secretKey: "SSECRET",
        expiresAt: Date.now() + duration * 1000,
      })),
      revokeSessionKey: vi.fn().mockResolvedValue(undefined),
    };
  });
  afterEach(() => vi.useRealTimers());

  it("creates a session with the default duration", async () => {
    const { result } = renderHook(() => useSessionKey("GW", 60));
    await act(async () => {
      await result.current.createSession();
    });
    expect(mocks.client.createSessionKey).toHaveBeenCalledWith(60);
    expect(result.current.sessionKey?.publicKey).toBe("GSESSION");
    expect(result.current.timeRemainingSeconds).toBe(60);
    expect(result.current.isExpired).toBe(false);
  });

  it("counts down and expires", async () => {
    const { result } = renderHook(() => useSessionKey("GW"));
    await act(async () => {
      await result.current.createSession(3);
    });
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.timeRemainingSeconds).toBe(2);
    act(() => vi.advanceTimersByTime(3000));
    expect(result.current.isExpired).toBe(true);
    expect(result.current.timeRemainingSeconds).toBe(0);
  });

  it("refuses to create a session before hydration", async () => {
    mocks.isMounted = false;
    const { result } = renderHook(() => useSessionKey("GW"));
    expect(result.current.isLoading).toBe(true);
    await act(async () => {
      await expect(result.current.createSession()).rejects.toThrow(/browser environment/);
    });
    expect(result.current.error).not.toBeNull();
  });

  it("surfaces createSessionKey failures", async () => {
    mocks.client.createSessionKey.mockImplementation(() => {
      throw "no entropy";
    });
    const { result } = renderHook(() => useSessionKey("GW"));
    await act(async () => {
      await expect(result.current.createSession()).rejects.toThrow("no entropy");
    });
    expect(result.current.sessionKey).toBeNull();
  });

  it("revokes on-chain then clears local state", async () => {
    const { result } = renderHook(() => useSessionKey("GW"));
    await act(async () => {
      await result.current.createSession();
    });
    await act(() => result.current.revokeSession());
    expect(mocks.client.revokeSessionKey).toHaveBeenCalledWith("GW", "GSESSION");
    expect(result.current.sessionKey).toBeNull();
  });

  it("revokes locally only when submitOnChain is false", async () => {
    const { result } = renderHook(() => useSessionKey("GW"));
    await act(async () => {
      await result.current.createSession();
    });
    await act(() => result.current.revokeSession(false));
    expect(mocks.client.revokeSessionKey).not.toHaveBeenCalled();
    expect(result.current.sessionKey).toBeNull();
  });

  it("keeps the session when on-chain revocation fails", async () => {
    mocks.client.revokeSessionKey.mockRejectedValue(new Error("tx failed"));
    const { result } = renderHook(() => useSessionKey("GW"));
    await act(async () => {
      await result.current.createSession();
    });
    await act(async () => {
      await expect(result.current.revokeSession()).rejects.toThrow("tx failed");
    });
    expect(result.current.sessionKey).not.toBeNull();
    expect(result.current.isRevoking).toBe(false);
  });

  it("is a no-op to revoke without a session", async () => {
    const { result } = renderHook(() => useSessionKey("GW"));
    await act(() => result.current.revokeSession());
    expect(mocks.client.revokeSessionKey).not.toHaveBeenCalled();
  });
});
