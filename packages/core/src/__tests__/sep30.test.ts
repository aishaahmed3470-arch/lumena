import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Keypair, Networks, TransactionBuilder, type Transaction } from "@stellar/stellar-sdk";
import { Sep30Client } from "../stellar/sep30.js";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("stellar/sep30", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const address = Keypair.random().publicKey();
  const client = new Sep30Client({ serverUrl: "https://recovery.example.com/", retry: { maxAttempts: 1 }, headers: { "X-App": "lumena" } });

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("registers an account with auth headers and body", async () => {
    fetchMock.mockResolvedValueOnce(json({ address, identities: [], signers: [] }));
    const req = { identities: [{ role: "owner", auth_methods: [{ type: "email", value: "a@b.c" }] }] };
    const res = await client.register(address, req as any, "jwt");
    expect(res.address).toBe(address);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://recovery.example.com/accounts/${address}`);
    expect(init.method).toBe("PUT");
    expect(init.headers).toMatchObject({ Authorization: "Bearer jwt", "X-App": "lumena", "Content-Type": "application/json" });
    expect(JSON.parse(init.body)).toEqual(req);
  });

  it("gets, lists and deletes accounts", async () => {
    fetchMock.mockResolvedValueOnce(json({ address }));
    expect((await client.getAccount(address, "t")).address).toBe(address);
    fetchMock.mockResolvedValueOnce(json({ accounts: [] }));
    await client.listAccounts("t", "G X");
    expect(fetchMock.mock.calls[1][0]).toBe("https://recovery.example.com/accounts?after=G%20X");
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(client.deleteAccount(address, "t")).resolves.toBeUndefined();
    expect(fetchMock.mock.calls[2][1].method).toBe("DELETE");
  });

  it("requests a signature", async () => {
    fetchMock.mockResolvedValueOnce(json({ signature: "sig", network_passphrase: Networks.TESTNET }));
    await client.requestSignature(address, "GSIGNER", "AAAA", "t");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://recovery.example.com/accounts/${address}/sign/GSIGNER`);
    expect(JSON.parse(init.body)).toEqual({ transaction: "AAAA" });
  });

  it("surfaces JSON error messages", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "not found" }, 404));
    await expect(client.getAccount(address, "t")).rejects.toThrow(/failed \(404\): not found/);
  });

  it("falls back to status text on malformed error body", async () => {
    fetchMock.mockResolvedValueOnce(new Response("oops", { status: 500, statusText: "Server Error" }));
    await expect(client.getAccount(address, "t")).rejects.toThrow(/failed \(500\)/);
  });

  it("rejects malformed JSON success bodies", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{bad", { status: 200 }));
    await expect(client.getAccount(address, "t")).rejects.toThrow();
  });

  it("propagates network errors / timeouts", async () => {
    fetchMock.mockRejectedValueOnce(new DOMException("timed out", "TimeoutError"));
    await expect(client.getAccount(address, "t")).rejects.toThrow(/timed out/);
  });

  it("retries transient failures when configured", async () => {
    const c = new Sep30Client({ serverUrl: "https://r.example.com", retry: { maxAttempts: 2, baseDelay: 1, jitter: 0 } });
    fetchMock.mockRejectedValueOnce(new TypeError("network")).mockResolvedValueOnce(json({ address }));
    await expect(c.getAccount(address, "t")).resolves.toMatchObject({ address });
  });

  describe("recover", () => {
    const newSigner = Keypair.random().publicKey();
    const signerA = Keypair.random();
    const signerB = Keypair.random();

    const signingResponse = (kp: Keypair) => async (_url: string, init: RequestInit) => {
      const tx = TransactionBuilder.fromXDR(JSON.parse(init.body as string).transaction, Networks.TESTNET) as Transaction;
      tx.sign(kp);
      return json({ signature: tx.toXDR(), network_passphrase: Networks.TESTNET });
    };

    it("fails when no signers are registered", async () => {
      fetchMock.mockResolvedValueOnce(json({ address, signers: [] }));
      await expect(client.recover({ address, authToken: "t", newSignerPublicKey: newSigner } as any)).rejects.toThrow(/no recovery signers/);
    });

    it("collects signatures from all signers, tolerating failures", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      fetchMock
        .mockResolvedValueOnce(json({ address, signers: [{ key: "s1" }, { key: "bad" }, { key: "s2" }] }))
        .mockImplementationOnce(signingResponse(signerA))
        .mockResolvedValueOnce(json({ error: "denied" }, 403))
        .mockImplementationOnce(signingResponse(signerB));
      const xdr = await client.recover({ address, authToken: "t", newSignerPublicKey: newSigner } as any);
      const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as Transaction;
      expect(tx.source).toBe(address);
      expect(tx.operations[0].type).toBe("setOptions");
      expect(tx.signatures.length).toBeGreaterThanOrEqual(2);
      expect(console.warn).toHaveBeenCalledTimes(1);
    });

    it("fails when every signer fails", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      fetchMock
        .mockResolvedValueOnce(json({ address, signers: [{ key: "s1" }] }))
        .mockResolvedValueOnce(json({ signature: "not-xdr" }));
      await expect(client.recover({ address, authToken: "t", newSignerPublicKey: newSigner } as any)).rejects.toThrow(/none of the registered recovery signers/);
    });
  });
});
