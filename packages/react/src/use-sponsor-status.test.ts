import { renderHook, waitFor, act } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useSponsorStatus } from "./use-sponsor-status.js";

const ok = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body }) as Response;

describe("useSponsorStatus", () => {
  it("fetches sponsor status with network and workload params", async () => {
    const status = { balance: 10, currency: "XLM", active: true };
    const fetcher = vi.fn().mockResolvedValue(ok(status));
    const { result } = renderHook(() =>
      useSponsorStatus({
        fetcher,
        baseUrl: "https://api",
        network: "testnet",
        workload: "swap",
        pollInterval: 0,
      }),
    );

    await waitFor(() => expect(result.current.status).toEqual(status));
    expect(result.current.error).toBeNull();
    expect(fetcher.mock.calls[0][0]).toBe(
      "https://api/sponsor/status?network=testnet&workload=swap",
    );
  });

  it("uses the bare path when no params are given", async () => {
    const fetcher = vi.fn().mockResolvedValue(ok({ balance: 0, currency: "XLM", active: false }));
    renderHook(() => useSponsorStatus({ fetcher, pollInterval: 0 }));
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    expect(fetcher.mock.calls[0][0]).toBe("/sponsor/status");
  });

  it("surfaces http errors", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 503, statusText: "Unavailable" } as Response);
    const { result } = renderHook(() => useSponsorStatus({ fetcher, pollInterval: 0 }));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.message).toContain("503 Unavailable");
    expect(result.current.status).toBeNull();
  });

  it("refetches on demand", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(ok({ balance: 1, currency: "XLM", active: true }))
      .mockResolvedValueOnce(ok({ balance: 2, currency: "XLM", active: true }));
    const { result } = renderHook(() => useSponsorStatus({ fetcher, pollInterval: 0 }));
    await waitFor(() => expect(result.current.status?.balance).toBe(1));
    await act(() => result.current.refetch());
    await waitFor(() => expect(result.current.status?.balance).toBe(2));
  });

  it("unmounts safely while a request is in flight", () => {
    const fetcher = vi.fn(() => new Promise<Response>(() => {}));
    const { unmount } = renderHook(() => useSponsorStatus({ fetcher, pollInterval: 0 }));
    expect(() => unmount()).not.toThrow();
  });
});
