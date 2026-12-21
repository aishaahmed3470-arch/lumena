import { renderHook, waitFor, act } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { usePolicy } from "./use-policy.js";

const ok = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body }) as Response;

describe("usePolicy", () => {
  it("fetches the wallet policy", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(ok({ walletId: "w 1", limit: 5 }));
    const { result } = renderHook(() =>
      usePolicy("w 1", { baseUrl: "https://api", fetchImpl }),
    );

    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.policy).toEqual({ walletId: "w 1", limit: 5 });
    expect(result.current.error).toBeNull();
    expect(fetchImpl).toHaveBeenCalledWith("https://api/wallets/w%201/policy");
  });

  it("does nothing without a wallet id", () => {
    const fetchImpl = vi.fn();
    const { result } = renderHook(() => usePolicy("", { fetchImpl }));
    expect(result.current.isLoading).toBe(false);
    expect(result.current.policy).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("reports non-ok responses as errors", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 404 } as Response);
    const { result } = renderHook(() => usePolicy("w1", { fetchImpl }));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.message).toContain("404");
    expect(result.current.isLoading).toBe(false);
  });

  it("normalizes non-Error rejections", async () => {
    const fetchImpl = vi.fn().mockRejectedValue("boom");
    const { result } = renderHook(() => usePolicy("w1", { fetchImpl }));
    await waitFor(() => expect(result.current.error?.message).toBe("boom"));
  });

  it("refetches on demand", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(ok({ walletId: "w1", v: 1 }))
      .mockResolvedValueOnce(ok({ walletId: "w1", v: 2 }));
    const { result } = renderHook(() => usePolicy("w1", { fetchImpl }));
    await waitFor(() => expect(result.current.policy?.v).toBe(1));
    act(() => result.current.refetch());
    await waitFor(() => expect(result.current.policy?.v).toBe(2));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("ignores results after unmount", async () => {
    let resolve!: (r: Response) => void;
    const fetchImpl = vi.fn(() => new Promise<Response>((r) => (resolve = r)));
    const { result, unmount } = renderHook(() => usePolicy("w1", { fetchImpl }));
    unmount();
    resolve(ok({ walletId: "w1" }));
    await Promise.resolve();
    expect(result.current.policy).toBeNull();
  });
});
