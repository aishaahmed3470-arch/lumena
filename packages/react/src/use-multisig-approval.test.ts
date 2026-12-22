import { renderHook, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ client: {} as Record<string, ReturnType<typeof vi.fn>> }));
vi.mock("./context.js", () => ({ useLumen: () => mocks }));

import { useMultiSigApproval, useProxyUpgrade } from "./use-multisig-approval.js";

const SESSION = { id: "s1", approvalUrl: "https://a/x", expiresAt: "2026-01-01" };
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("useMultiSigApproval", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.client = { get: vi.fn(), post: vi.fn() };
  });
  afterEach(() => vi.useRealTimers());

  it("creates a session, polls until approved and merges", async () => {
    mocks.client.get.mockImplementation(async (url: string) => {
      if (url.startsWith("/multisig/session?")) return SESSION;
      if (url.endsWith("/merge")) return { mergedXdr: "MERGED" };
      return { status: mocks.client.get.mock.calls.length > 2 ? "approved" : "pending" };
    });
    const onMerged = vi.fn();
    const { result } = renderHook(() => useMultiSigApproval({ pollInterval: 100, onMerged }));

    await act(() => result.current.createSession("XDR+", "GW"));
    expect(result.current.status).toBe("pending");
    expect(result.current.qrValue).toBe(`web+lumen:cosign?url=${encodeURIComponent(SESSION.approvalUrl)}`);
    expect(mocks.client.get.mock.calls[0][0]).toBe("/multisig/session?xdr=XDR%2B&walletId=GW");

    await tick(100);
    expect(result.current.status).toBe("pending");
    await tick(100);
    expect(result.current.status).toBe("merged");
    expect(result.current.mergedXdr).toBe("MERGED");
    expect(onMerged).toHaveBeenCalledWith("MERGED");
  });

  it.each([
    ["rejected", "Session rejected"],
    ["expired", undefined],
  ])("stops polling when the session is %s", async (status, message) => {
    mocks.client.get.mockResolvedValueOnce(SESSION).mockResolvedValue({ status });
    const onFailed = vi.fn();
    const { result } = renderHook(() => useMultiSigApproval({ pollInterval: 50, onFailed }));
    await act(() => result.current.createSession("X", "GW"));
    await tick(50);
    expect(result.current.status).toBe(status);
    if (message) expect(onFailed).toHaveBeenCalledWith(message);
    await tick(200);
    expect(mocks.client.get).toHaveBeenCalledTimes(2);
  });

  it("handles merge, poll and create failures", async () => {
    mocks.client.get
      .mockResolvedValueOnce(SESSION)
      .mockResolvedValueOnce({ status: "approved" })
      .mockRejectedValueOnce(new Error("merge failed"));
    const onFailed = vi.fn();
    const { result } = renderHook(() => useMultiSigApproval({ pollInterval: 10, onFailed }));
    await act(() => result.current.createSession("X", "GW"));
    await tick(10);
    expect(result.current.status).toBe("error");
    expect(onFailed).toHaveBeenCalledWith("merge failed");

    mocks.client.get.mockResolvedValueOnce(SESSION).mockRejectedValueOnce(new Error("offline"));
    await act(() => result.current.createSession("X", "GW"));
    await tick(10);
    expect(result.current.error?.message).toBe("offline");

    mocks.client.get.mockRejectedValueOnce(new Error("bad xdr"));
    await act(() => result.current.createSession("X", "GW"));
    expect(result.current.status).toBe("error");
    expect(result.current.error?.message).toBe("bad xdr");
  });

  it("cancels polling and resets", async () => {
    mocks.client.get.mockResolvedValueOnce(SESSION).mockResolvedValue({ status: "pending" });
    const { result } = renderHook(() => useMultiSigApproval({ pollInterval: 10 }));
    await act(() => result.current.createSession("X", "GW"));
    act(() => result.current.cancel());
    await tick(100);
    expect(mocks.client.get).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("idle");
    expect(result.current.qrValue).toBeNull();
    act(() => result.current.reset());
    expect(result.current.session).toBeNull();
  });

  it("stops polling on unmount", async () => {
    mocks.client.get.mockResolvedValueOnce(SESSION).mockResolvedValue({ status: "pending" });
    const { result, unmount } = renderHook(() => useMultiSigApproval({ pollInterval: 10 }));
    await act(() => result.current.createSession("X", "GW"));
    unmount();
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.client.get).toHaveBeenCalledTimes(1);
  });
});

describe("useProxyUpgrade", () => {
  const proposal = (over: Record<string, unknown> = {}) => ({
    id: "p1",
    proxyAddress: "C1",
    wasmHash: "h",
    approvals: 1,
    threshold: 2,
    timelockEndsAt: "t",
    executable: false,
    ...over,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    mocks.client = { get: vi.fn().mockResolvedValue(proposal()), post: vi.fn() };
  });
  afterEach(() => vi.useRealTimers());

  it("does nothing to approve or execute without a proposal", async () => {
    const { result } = renderHook(() => useProxyUpgrade());
    await act(() => result.current.approveUpgrade());
    await act(() => result.current.executeUpgrade());
    expect(mocks.client.post).not.toHaveBeenCalled();
    expect(result.current.status).toBe("idle");
  });

  it("proposes, records partial approvals and executes", async () => {
    const onExecuted = vi.fn();
    mocks.client.post
      .mockResolvedValueOnce(proposal())
      .mockResolvedValueOnce(proposal({ approvals: 2, executable: true }))
      .mockResolvedValueOnce(proposal({ approvals: 2, executable: true }));
    const { result } = renderHook(() => useProxyUpgrade({ pollInterval: 10, onExecuted }));

    await act(() => result.current.proposeUpgrade("C1", "h"));
    expect(result.current.status).toBe("proposed");
    expect(result.current.executable).toBe(false);
    await tick(10);
    expect(mocks.client.get).toHaveBeenCalledWith("/proxy/upgrade/p1");

    await act(() => result.current.approveUpgrade());
    expect(result.current.status).toBe("approved");
    expect(result.current.executable).toBe(true);

    await act(() => result.current.executeUpgrade());
    expect(result.current.status).toBe("executed");
    expect(onExecuted).toHaveBeenCalledWith(expect.objectContaining({ approvals: 2 }));
  });

  it("reports propose, approve, execute and poll failures", async () => {
    const onFailed = vi.fn();
    const { result } = renderHook(() => useProxyUpgrade({ pollInterval: 10, onFailed }));

    mocks.client.post.mockRejectedValueOnce(new Error("propose failed"));
    await act(() => result.current.proposeUpgrade("C1", "h"));
    expect(result.current.status).toBe("error");

    mocks.client.post.mockResolvedValueOnce(proposal());
    await act(() => result.current.proposeUpgrade("C1", "h"));
    mocks.client.post.mockRejectedValueOnce(new Error("approve failed"));
    await act(() => result.current.approveUpgrade());
    expect(result.current.error?.message).toBe("approve failed");

    mocks.client.post.mockRejectedValueOnce(new Error("execute failed"));
    await act(() => result.current.executeUpgrade());
    expect(result.current.error?.message).toBe("execute failed");

    mocks.client.get.mockRejectedValueOnce(new Error("poll failed"));
    await tick(10);
    expect(result.current.error?.message).toBe("poll failed");
    expect(onFailed).toHaveBeenCalledTimes(4);
  });

  it("cancels an upgrade", async () => {
    mocks.client.post.mockResolvedValueOnce(proposal());
    const { result } = renderHook(() => useProxyUpgrade({ pollInterval: 10 }));
    await act(() => result.current.proposeUpgrade("C1", "h"));
    act(() => result.current.cancelUpgrade());
    expect(result.current.status).toBe("cancelled");
    expect(result.current.proposal).toBeNull();
    await tick(50);
    expect(mocks.client.get).not.toHaveBeenCalled();
  });
});
