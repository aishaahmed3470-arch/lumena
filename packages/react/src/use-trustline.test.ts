import { renderHook, waitFor, act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ client: {} as Record<string, ReturnType<typeof vi.fn>> }));
vi.mock("./context.js", () => ({ useLumen: () => mocks }));

import { useTrustline } from "./use-trustline.js";

const ISSUER = "GISSUER";

describe("useTrustline", () => {
  beforeEach(() => {
    mocks.client = {
      getBalance: vi.fn(),
      get: vi.fn(),
      changeTrust: vi.fn().mockResolvedValue(undefined),
    };
  });

  it("detects a trustline via getBalance", async () => {
    mocks.client.getBalance.mockResolvedValue("12.5");
    const { result } = renderHook(() => useTrustline("GW", "USDC", ISSUER));
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.hasTrustline).toBe(true);
    expect(result.current.balance).toBe("12.5");
    expect(mocks.client.get).not.toHaveBeenCalled();
  });

  it("falls back to the account endpoint for unknown assets", async () => {
    mocks.client.getBalance.mockRejectedValue(new Error("unknown asset"));
    mocks.client.get.mockResolvedValue({
      balances: [{ asset_type: "credit_alphanum4", asset_code: "FOO", asset_issuer: ISSUER, balance: "3" }],
    });
    const { result } = renderHook(() => useTrustline("GW", "FOO", ISSUER));
    await waitFor(() => expect(result.current.hasTrustline).toBe(true));
    expect(result.current.balance).toBe("3");
    expect(mocks.client.get).toHaveBeenCalledWith("/wallet/GW/account");
  });

  it("reports no trustline when nothing matches or the proxy fails", async () => {
    mocks.client.getBalance.mockRejectedValue(new Error("unknown"));
    mocks.client.get.mockRejectedValue(new Error("404"));
    const { result } = renderHook(() => useTrustline("GW", "FOO", ISSUER));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.hasTrustline).toBe(false);
    expect(result.current.balance).toBe("0");
    expect(result.current.error).toBeNull();
  });

  it("adds a trustline and refetches", async () => {
    mocks.client.getBalance.mockResolvedValue("0");
    const { result } = renderHook(() => useTrustline("GW", "USDC", ISSUER));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(() => result.current.addTrustline("100"));
    expect(mocks.client.changeTrust).toHaveBeenCalledWith("GW", "USDC", ISSUER, "100");
    expect(mocks.client.getBalance).toHaveBeenCalledTimes(2);
  });

  it("removes a trustline with a zero limit", async () => {
    mocks.client.getBalance.mockResolvedValue("0");
    const { result } = renderHook(() => useTrustline("GW", "USDC", ISSUER));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(() => result.current.removeTrustline());
    expect(mocks.client.changeTrust).toHaveBeenCalledWith("GW", "USDC", ISSUER, "0");
  });

  it("surfaces changeTrust failures", async () => {
    mocks.client.getBalance.mockResolvedValue("0");
    mocks.client.changeTrust.mockRejectedValue("denied");
    const { result } = renderHook(() => useTrustline("GW", "USDC", ISSUER));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(async () => {
      await expect(result.current.addTrustline()).rejects.toThrow("denied");
    });
    expect(result.current.error?.message).toBe("denied");
    await act(async () => {
      await expect(result.current.removeTrustline()).rejects.toThrow("denied");
    });
    expect(result.current.isLoading).toBe(false);
  });
});
