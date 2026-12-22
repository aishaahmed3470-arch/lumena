import { renderHook, act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ client: {} as Record<string, ReturnType<typeof vi.fn>> }));
vi.mock("./context.js", () => ({ useLumen: () => mocks }));

import { useInvokeContract } from "./use-invoke-contract.js";
import { useSimulateContract } from "./use-simulate-contract.js";
import { useSorobanContract } from "./use-soroban-contract.js";

beforeEach(() => {
  mocks.client = {
    simulateContract: vi.fn().mockResolvedValue({ successful: true, returnValue: 7, minResourceFee: "120" }),
    invokeContract: vi.fn().mockResolvedValue({ hash: "h1" }),
    isContractRegistered: vi.fn().mockResolvedValue(true),
  };
});

const params = { walletId: "GW", contractId: "C1", method: "transfer", args: [] };

describe("useSimulateContract", () => {
  it("returns the simulation result", async () => {
    const { result } = renderHook(() => useSimulateContract());
    await act(() => result.current.simulate(params));
    expect(result.current.data).toMatchObject({ returnValue: 7 });
    expect(result.current.loading).toBe(false);
    expect(mocks.client.simulateContract).toHaveBeenCalledWith("GW", "C1", "transfer", []);
  });

  it("surfaces simulation errors", async () => {
    mocks.client.simulateContract.mockRejectedValue("host error");
    const { result } = renderHook(() => useSimulateContract());
    await act(async () => {
      await expect(result.current.simulate(params)).rejects.toThrow("host error");
    });
    expect(result.current.error?.message).toBe("host error");
  });
});

describe("useInvokeContract", () => {
  it("invokes without a policy guard", async () => {
    const { result } = renderHook(() => useInvokeContract());
    await act(() => result.current.invoke({ ...params, fee: "100" }));
    expect(result.current.data).toEqual({ hash: "h1" });
    expect(mocks.client.isContractRegistered).not.toHaveBeenCalled();
    expect(mocks.client.invokeContract).toHaveBeenCalledWith("GW", "C1", "transfer", [], "100");
  });

  it("checks the policy-guard registry", async () => {
    const { result } = renderHook(() => useInvokeContract({ policyGuardId: "PG" }));
    await act(() => result.current.invoke(params));
    expect(mocks.client.isContractRegistered).toHaveBeenCalledWith("PG", "C1");

    mocks.client.isContractRegistered.mockResolvedValue(false);
    await act(async () => {
      await expect(result.current.invoke(params)).rejects.toThrow(/not registered/);
    });
    expect(result.current.error?.message).toMatch(/not registered/);
  });

  it("rejects targets outside the authorized list", async () => {
    const { result } = renderHook(() =>
      useInvokeContract({ policyGuardId: "PG", authorizedTargets: ["C2"] }),
    );
    await act(async () => {
      await expect(result.current.invoke(params)).rejects.toThrow(/not an authorized call target/);
    });
    expect(mocks.client.invokeContract).not.toHaveBeenCalled();
  });

  it("resets state", async () => {
    mocks.client.invokeContract.mockRejectedValue(new Error("fail"));
    const { result } = renderHook(() => useInvokeContract());
    await act(async () => {
      await expect(result.current.invoke(params)).rejects.toThrow("fail");
    });
    act(() => result.current.reset());
    expect(result.current.error).toBeNull();
    expect(result.current.data).toBeUndefined();
  });
});

describe("useSorobanContract", () => {
  type Spec = {
    balance: { args: [string]; returns: number };
    transfer: { args: [string, string, bigint]; returns: void };
  };
  const spec = { balance: { args: ["address"] }, transfer: { args: ["address", "address", "i128"] } } as const;
  const setup = () =>
    renderHook(() => useSorobanContract<Spec>("C1", spec, { walletId: "GW", fee: "200" }));

  it("encodes arguments and simulates", async () => {
    const { result } = setup();
    let res: unknown;
    await act(async () => {
      res = await result.current.simulate("balance", "GA");
    });
    expect(res).toMatchObject({ returnValue: 7 });
    expect(mocks.client.simulateContract).toHaveBeenCalledWith("GW", "C1", "balance", [
      { value: "GA", type: "address" },
    ]);
  });

  it("estimates the fee", async () => {
    const { result } = setup();
    await act(async () => {
      expect(await result.current.estimateFee("balance", "GA")).toBe("120");
    });
    mocks.client.simulateContract.mockResolvedValue({ successful: true });
    await act(async () => {
      expect(await result.current.estimateFee("balance", "GA")).toBe("0");
    });
  });

  it("simulates then invokes", async () => {
    const { result } = setup();
    await act(async () => {
      expect(await result.current.invoke("transfer", "GA", "GB", 5n)).toEqual({ hash: "h1" });
    });
    expect(mocks.client.invokeContract).toHaveBeenCalledWith(
      "GW",
      "C1",
      "transfer",
      [
        { value: "GA", type: "address" },
        { value: "GB", type: "address" },
        { value: 5n, type: "i128" },
      ],
      "200",
    );
  });

  it("does not invoke when simulation fails", async () => {
    mocks.client.simulateContract.mockResolvedValue({ successful: false, error: "trap" });
    const { result } = setup();
    await act(async () => {
      await expect(result.current.invoke("transfer", "GA", "GB", 5n)).rejects.toThrow(
        "C1.transfer: Simulation failed: trap",
      );
    });
    expect(mocks.client.invokeContract).not.toHaveBeenCalled();
    expect(result.current.error).not.toBeNull();
    act(() => result.current.reset());
    expect(result.current.error).toBeNull();
  });

  it("validates method names and argument counts", async () => {
    const { result } = setup();
    const call = result.current.simulate as unknown as (m: string, ...a: unknown[]) => Promise<unknown>;
    await act(async () => {
      await expect(call("mint", 1)).rejects.toThrow(/Unknown method "mint"/);
      await expect(call("balance")).rejects.toThrow(/expects 1 argument\(s\), received 0/);
    });
  });
});
