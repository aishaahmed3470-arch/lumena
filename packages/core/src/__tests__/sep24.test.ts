import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sep24Client } from "../stellar/sep24.js";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("stellar/sep24", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const client = new Sep24Client("https://anchor.example.com/sep24/");

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("strips trailing slash from anchor url", () => {
    expect(client.anchorUrl).toBe("https://anchor.example.com/sep24");
  });

  it("parses /info", async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        assets: { USDC: { deposit: { enabled: true, min_amount: 1, fee_fixed: 0.5 }, withdraw: {} } },
        authentication_required: true,
      }),
    );
    const info = await client.fetchInfo();
    expect(fetchMock).toHaveBeenCalledWith("https://anchor.example.com/sep24/info", expect.anything());
    expect(info.authenticationRequired).toBe(true);
    expect(info.assets.USDC).toMatchObject({ depositEnabled: true, withdrawEnabled: false, depositMinAmount: 1, depositFeeFixed: 0.5 });
  });

  it("defaults missing /info fields", async () => {
    fetchMock.mockResolvedValueOnce(json({}));
    expect(await client.fetchInfo()).toEqual({ assets: {}, authenticationRequired: false });
  });

  it("initiates deposit with form body and JWT", async () => {
    fetchMock.mockResolvedValueOnce(json({ id: "tx1", url: "https://anchor/i" }));
    const r = await client.initiateDeposit({ assetCode: "USDC", account: "GABC", jwt: "tok", extraFields: { lang: "en" } });
    expect(r).toEqual({ id: "tx1", url: "https://anchor/i", type: "interactive_customer_info_needed" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://anchor.example.com/sep24/transactions/deposit/interactive");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer tok");
    expect((init.body as FormData).get("asset_code")).toBe("USDC");
    expect((init.body as FormData).get("lang")).toBe("en");
  });

  it("initiates withdrawal without JWT", async () => {
    fetchMock.mockResolvedValueOnce(json({ id: "w1", url: "u", type: "custom" }));
    const r = await client.initiateWithdrawal({ assetCode: "USDC", account: "GABC" });
    expect(r.type).toBe("custom");
    expect(fetchMock.mock.calls[0][0]).toMatch(/withdraw\/interactive$/);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });

  it("maps a single transaction", async () => {
    fetchMock.mockResolvedValueOnce(json({ transaction: { id: "a b", kind: "deposit", status: "completed", amount_in: "10", stellar_transaction_id: "h" } }));
    const tx = await client.fetchTransaction("a b", "jwt");
    expect(fetchMock.mock.calls[0][0]).toBe("https://anchor.example.com/sep24/transaction?id=a%20b");
    expect(tx).toMatchObject({ id: "a b", status: "completed", amountIn: "10", stellarTransactionId: "h" });
  });

  it("lists transactions with query params", async () => {
    fetchMock.mockResolvedValueOnce(json({ transactions: [{ id: "1", status: "pending_anchor" }] }));
    const txs = await client.fetchTransactions("GABC", undefined, { limit: "5" });
    expect(fetchMock.mock.calls[0][0]).toContain("/transactions?account=GABC&limit=5");
    expect(txs).toHaveLength(1);
    fetchMock.mockResolvedValueOnce(json({}));
    expect(await client.fetchTransactions("GABC")).toEqual([]);
  });

  it("throws on HTTP errors after retries", async () => {
    fetchMock.mockImplementation(async () => new Response("nope", { status: 500 }));
    await expect(client.fetchInfo()).rejects.toThrow(/\/info failed: 500 — nope/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("recovers from a transient failure", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("network")).mockResolvedValueOnce(json({}));
    await expect(client.fetchInfo()).resolves.toBeDefined();
  });

  it("rejects malformed JSON", async () => {
    fetchMock.mockImplementation(async () => new Response("{bad", { status: 200 }));
    await expect(client.fetchInfo()).rejects.toThrow();
  });

  describe("pollTransaction", () => {
    it("polls until a terminal status", async () => {
      fetchMock
        .mockResolvedValueOnce(json({ transaction: { id: "1", status: "pending_anchor" } }))
        .mockResolvedValueOnce(json({ transaction: { id: "1", status: "error", message: "x" } }));
      const updates: string[] = [];
      const tx = await client.pollTransaction("1", undefined, { intervalMs: 1, onStatusUpdate: (t) => updates.push(t.status) });
      expect(tx.status).toBe("error");
      expect(updates).toEqual(["pending_anchor", "error"]);
    });

    it("times out after maxAttempts", async () => {
      fetchMock.mockImplementation(async () => json({ transaction: { id: "1", status: "pending_user" } }));
      await expect(client.pollTransaction("1", undefined, { intervalMs: 1, maxAttempts: 2 })).rejects.toThrow(/timed out after 2 attempts/);
    });

    it("aborts when signal is aborted", async () => {
      const ctrl = new AbortController();
      ctrl.abort();
      await expect(client.pollTransaction("1", undefined, { signal: ctrl.signal })).rejects.toThrow();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
