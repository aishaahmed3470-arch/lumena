import { renderHook, waitFor, act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ client: {} as Record<string, ReturnType<typeof vi.fn>> }));
vi.mock("./context.js", () => ({ useLumen: () => mocks }));

import { useApproveToken, useTokenAllowance } from "./use-token-allowance.js";

describe("useTokenAllowance", () => {
  beforeEach(() => {
    mocks.client = {
      simulateContract: vi.fn(),
      getAllowanceExpirationLedger: vi.fn().mockResolvedValue(500),
      getLatestLedger: vi.fn().mockResolvedValue(100),
      invokeContract: vi.fn().mockResolvedValue({ hash: "abc" }),
    };
  });

  it("reads the allowance and expiration ledger", async () => {
    mocks.client.simulateContract.mockResolvedValue({ successful: true, returnValue: "42" });
    const { result } = renderHook(() => useTokenAllowance("CTOKEN", "GSPENDER", "GOWNER"));
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.allowance).toEqual({ amount: 42n, expirationLedger: 500 });
    expect(mocks.client.simulateContract).toHaveBeenCalledWith("GOWNER", "CTOKEN", "allowance", [
      { value: "GOWNER", type: "address" },
      { value: "GSPENDER", type: "address" },
    ]);
  });

  it("defaults a missing return value to zero", async () => {
    mocks.client.simulateContract.mockResolvedValue({ successful: true });
    mocks.client.getAllowanceExpirationLedger.mockResolvedValue(null);
    const { result } = renderHook(() => useTokenAllowance("C", "S", "O"));
    await waitFor(() => expect(result.current.allowance).toEqual({ amount: 0n, expirationLedger: null }));
  });

  it("reports failed simulations", async () => {
    mocks.client.simulateContract.mockResolvedValue({ successful: false, error: "trap" });
    const { result } = renderHook(() => useTokenAllowance("C", "S", "O"));
    await waitFor(() => expect(result.current.error?.message).toBe("trap"));

    mocks.client.simulateContract.mockResolvedValue({ successful: false });
    await act(() => result.current.refetch());
    expect(result.current.error?.message).toBe("Allowance simulation failed");
  });

  it("normalizes non-Error rejections", async () => {
    mocks.client.simulateContract.mockRejectedValue("rpc down");
    const { result } = renderHook(() => useTokenAllowance("C", "S", "O"));
    await waitFor(() => expect(result.current.error?.message).toBe("rpc down"));
  });
});

describe("useApproveToken", () => {
  beforeEach(() => {
    mocks.client = {
      getLatestLedger: vi.fn().mockResolvedValue(100),
      invokeContract: vi.fn().mockResolvedValue({ hash: "abc" }),
    };
  });

  it("approves with an expiration computed from the latest ledger", async () => {
    const { result } = renderHook(() => useApproveToken("GOWNER"));
    let res: unknown;
    await act(async () => {
      res = await result.current.approve("CTOKEN", "GSPENDER", 5n, 20);
    });
    expect(res).toEqual({ hash: "abc", expirationLedger: 120 });
    expect(result.current.data).toEqual({ hash: "abc", expirationLedger: 120 });
    expect(mocks.client.invokeContract).toHaveBeenCalledWith("GOWNER", "CTOKEN", "approve", [
      { value: "GOWNER", type: "address" },
      { value: "GSPENDER", type: "address" },
      { value: 5n, type: "i128" },
      { value: 120, type: "u32" },
    ]);
  });

  it("surfaces errors and resets state", async () => {
    mocks.client.invokeContract.mockRejectedValue("rejected");
    const { result } = renderHook(() => useApproveToken("GOWNER"));
    await act(async () => {
      await expect(result.current.approve("C", "S", 1n, 1)).rejects.toThrow("rejected");
    });
    expect(result.current.error?.message).toBe("rejected");
    expect(result.current.loading).toBe(false);
    act(() => result.current.reset());
    expect(result.current.error).toBeNull();
    expect(result.current.data).toBeUndefined();
  });
});
