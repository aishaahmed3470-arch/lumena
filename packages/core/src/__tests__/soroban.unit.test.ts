import { describe, it, expect, vi, afterEach } from "vitest";
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { StellarClient } from "../stellar/client.js";
import { toScVal, fromScVal, sc } from "../soroban/scval.js";
import { ContractClient } from "../soroban/client.js";
import { StellarRpcClient } from "../stellar/rpc-client.js";

describe("Soroban ScVal Conversion & ContractClient Unit Tests", () => {
  const contractId = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
  const userAddress = Keypair.random().publicKey();

  describe("toScVal & fromScVal", () => {
    it("converts boolean values", () => {
      const scValTrue = toScVal(true);
      expect(fromScVal(scValTrue)).toBe(true);

      const scValFalse = toScVal(false);
      expect(fromScVal(scValFalse)).toBe(false);
    });

    it("converts integer numbers and bigints", () => {
      const scValNum = toScVal(42, "u32");
      expect(fromScVal(scValNum)).toBe(42);

      const scValBig = toScVal(1000000000000n, "i128");
      expect(fromScVal(scValBig)).toBe(1000000000000n);
    });

    it("converts strings and symbols", () => {
      const scValStr = toScVal("hello world", "string");
      expect(fromScVal(scValStr)).toBe("hello world");

      const scValSym = toScVal("transfer", "symbol");
      expect(fromScVal(scValSym)).toBe("transfer");
    });

    it("converts Stellar addresses", () => {
      const scValAddr = toScVal(userAddress, "address");
      expect(fromScVal(scValAddr)).toBe(userAddress);
    });

    it("infers address type for 56-char G/C keys", () => {
      const scValInferred = toScVal(userAddress);
      expect(fromScVal(scValInferred)).toBe(userAddress);
    });

    it("converts bytes buffers", () => {
      const buf = Buffer.from("deadbeef", "hex");
      const scValBytes = toScVal(buf, "bytes");
      const res = fromScVal(scValBytes);
      expect(Buffer.from(res).toString("hex")).toBe("deadbeef");
    });

    it("decodes scvBool to boolean", () => {
      expect(fromScVal(xdr.ScVal.scvBool(true))).toBe(true);
      expect(fromScVal(xdr.ScVal.scvBool(false))).toBe(false);
    });

    it("decodes scvSymbol to string", () => {
      const scVal = xdr.ScVal.scvSymbol("transfer");
      expect(fromScVal(scVal)).toBe("transfer");
    });

    it("decodes scvBytes to Uint8Array", () => {
      const scVal = xdr.ScVal.scvBytes(Buffer.from("cafebabe", "hex"));
      const res = fromScVal(scVal);
      expect(res).toBeInstanceOf(Uint8Array);
      expect(Buffer.from(res).toString("hex")).toBe("cafebabe");
    });

    it("decodes scvAddress to string", () => {
      const scVal = toScVal(userAddress, "address");
      expect(scVal.switch().name).toBe("scvAddress");
      expect(fromScVal(scVal)).toBe(userAddress);
    });

    it("decodes scvI128 to bigint", () => {
      const scVal = toScVal(-1234567890123456789n, "i128");
      expect(scVal.switch().name).toBe("scvI128");
      expect(fromScVal(scVal)).toBe(-1234567890123456789n);
    });

    it("decodes scvU128 to bigint", () => {
      const scVal = toScVal(340282366920938463463374607431768211455n, "u128");
      expect(scVal.switch().name).toBe("scvU128");
      expect(fromScVal(scVal)).toBe(340282366920938463463374607431768211455n);
    });

    it("decodes scvVec to array", () => {
      const scVal = xdr.ScVal.scvVec([
        toScVal(1, "u32"),
        toScVal("two", "string"),
        toScVal(true),
      ]);
      expect(fromScVal(scVal)).toEqual([1, "two", true]);
    });

    it("decodes scvMap to object", () => {
      const scVal = xdr.ScVal.scvMap([
        new xdr.ScMapEntry({
          key: toScVal("a", "symbol"),
          val: toScVal(1, "u32"),
        }),
        new xdr.ScMapEntry({
          key: toScVal("b", "symbol"),
          val: toScVal(2, "u32"),
        }),
      ]);
      expect(fromScVal(scVal)).toEqual({ a: 1, b: 2 });
    });
  });

  describe("sc builders", () => {
    it("sc.address round-trips and validates input", () => {
      const scVal = sc.address(userAddress);
      expect(scVal.switch().name).toBe("scvAddress");
      expect(fromScVal(scVal)).toBe(userAddress);

      expect(() => sc.address("not-an-address")).toThrow();
      expect(() => sc.address("")).toThrow();
    });

    it("sc.i128 round-trips and rejects out-of-range values", () => {
      const scVal = sc.i128(-42n);
      expect(scVal.switch().name).toBe("scvI128");
      expect(fromScVal(scVal)).toBe(-42n);

      const max = (1n << 127n) - 1n;
      const min = -(1n << 127n);
      expect(fromScVal(sc.i128(max))).toBe(max);
      expect(fromScVal(sc.i128(min))).toBe(min);

      expect(() => sc.i128(max + 1n)).toThrow();
      expect(() => sc.i128(min - 1n)).toThrow();
    });

    it("sc.u64 round-trips and rejects out-of-range values", () => {
      const scVal = sc.u64(123n);
      expect(scVal.switch().name).toBe("scvU64");
      expect(fromScVal(scVal)).toBe(123n);

      const max = (1n << 64n) - 1n;
      expect(fromScVal(sc.u64(max))).toBe(max);

      expect(() => sc.u64(max + 1n)).toThrow();
      expect(() => sc.u64(-1n)).toThrow();
    });

    it("sc.symbol round-trips and rejects invalid symbols", () => {
      const scVal = sc.symbol("transfer");
      expect(scVal.switch().name).toBe("scvSymbol");
      expect(fromScVal(scVal)).toBe("transfer");

      expect(() => sc.symbol("has space")).toThrow();
      expect(() => sc.symbol("")).toThrow();
      expect(() => sc.symbol("a".repeat(33))).toThrow();
    });

    it("sc.map round-trips and rejects duplicate keys", () => {
      const scVal = sc.map({ a: 1, b: 2 });
      expect(scVal.switch().name).toBe("scvMap");
      expect(fromScVal(scVal)).toEqual({ a: 1, b: 2 });

      expect(() =>
        sc.map([
          { key: sc.symbol("a"), value: sc.u32(1) },
          { key: sc.symbol("a"), value: sc.u32(2) },
        ]),
      ).toThrow();
    });

    it("sc.vec round-trips and composes with nested values", () => {
      const scVal = sc.vec([sc.u32(1), sc.symbol("two"), sc.bool(true)]);
      expect(scVal.switch().name).toBe("scvVec");
      expect(fromScVal(scVal)).toEqual([1, "two", true]);

      const nested = sc.map({
        items: sc.vec([sc.i128(1n), sc.i128(2n)]),
        owner: sc.address(userAddress),
      });
      expect(fromScVal(nested)).toEqual({
        items: [1n, 2n],
        owner: userAddress,
      });
    });
  });

  describe("ContractClient", () => {
    const client = new StellarClient({ network: "local" });
    const contractClient = new ContractClient(client);

    it("builds invokeContractFunction operation with encoded arguments", () => {
      const op = contractClient.buildInvocationOperation({
        contractId,
        method: "transfer",
        args: [
          { value: userAddress, type: "address" },
          { value: 5000n, type: "i128" },
        ],
      });

      expect(op.body().switch()).toBe(xdr.OperationType.invokeHostFunction());
    });

    it("simulates contract call and parses return value", async () => {
      const mockRetval = toScVal(12345n, "i128");
      vi.spyOn(client.rpc, "simulateTransaction").mockResolvedValue({
        result: {
          retval: mockRetval,
        },
        minResourceFee: "1000",
        cost: {
          cpuInsns: "15000",
          memBytes: "4096",
        },
      } as any);

      const sim = await contractClient.simulate({
        contractId,
        method: "balance",
        args: [userAddress],
      });

      expect(sim.successful).toBe(true);
      expect(sim.returnValue).toBe(12345n);
      expect(sim.minResourceFee).toBe("1000");
      expect(sim.cpuInstructions).toBe(15000);
      expect(sim.memoryBytes).toBe(4096);
    });
  });

  describe("StellarRpcClient", () => {
    const rpcUrl = "https://soroban-testnet.stellar.org";
    const fetchMock = vi.fn();

    afterEach(() => {
      vi.unstubAllGlobals();
      fetchMock.mockReset();
    });

    const stubFetch = () => {
      vi.stubGlobal("fetch", fetchMock);
    };

    const jsonResponse = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });

    it("uses the provided URL and defaults to the network's RPC URL", () => {
      const explicit = new StellarRpcClient({ url: rpcUrl });
      expect(explicit.url).toBe(rpcUrl);

      const fromNetwork = new StellarRpcClient({ network: "testnet" });
      expect(fromNetwork.url).toBe("https://soroban-testnet.stellar.org");

      const fromLocal = new StellarRpcClient({ network: "local" });
      expect(fromLocal.url).toBe("http://localhost:8000/soroban/rpc");
    });

    it("rejects invalid configuration input", () => {
      expect(() => new StellarRpcClient({ url: "" })).toThrow();
      expect(() => new StellarRpcClient({ url: "not-a-url" })).toThrow();
      expect(() => new StellarRpcClient({ url: "ftp://example.com" })).toThrow();
      expect(() => new StellarRpcClient({ url: rpcUrl, timeoutMs: 0 })).toThrow();
      expect(() => new StellarRpcClient({ url: rpcUrl, timeoutMs: -1 })).toThrow();
    });

    it("sends a JSON-RPC request and returns the result", async () => {
      stubFetch();
      fetchMock.mockResolvedValue(
        jsonResponse({ jsonrpc: "2.0", id: 1, result: { latestLedger: 42 } }),
      );

      const rpc = new StellarRpcClient({ url: rpcUrl });
      const result = await rpc.request<{ latestLedger: number }>("getLatestLedger");

      expect(result).toEqual({ latestLedger: 42 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [calledUrl, init] = fetchMock.mock.calls[0];
      expect(calledUrl).toBe(rpcUrl);
      expect(init.method).toBe("POST");
      expect(init.headers["content-type"]).toBe("application/json");
      const payload = JSON.parse(init.body);
      expect(payload.jsonrpc).toBe("2.0");
      expect(payload.method).toBe("getLatestLedger");
      expect(payload.params).toEqual([]);
    });

    it("passes params through to the RPC endpoint", async () => {
      stubFetch();
      fetchMock.mockResolvedValue(
        jsonResponse({ jsonrpc: "2.0", id: 1, result: { sequence: 7 } }),
      );

      const rpc = new StellarRpcClient({ url: rpcUrl });
      await rpc.request("getLedger", { sequence: 7 });

      const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(payload.params).toEqual({ sequence: 7 });
    });

    it("rejects invalid request input", async () => {
      const rpc = new StellarRpcClient({ url: rpcUrl });
      await expect(rpc.request("")).rejects.toThrow();
      await expect(rpc.request("   ")).rejects.toThrow();
      await expect(rpc.request("getLedger", undefined, { retries: -1 })).rejects.toThrow();
    });

    it("surfaces JSON-RPC errors from the server", async () => {
      stubFetch();
      fetchMock.mockResolvedValue(
        jsonResponse({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32601, message: "Method not found" },
        }),
      );

      const rpc = new StellarRpcClient({ url: rpcUrl });
      await expect(rpc.request("unknownMethod")).rejects.toThrow(/Method not found/);
    });

    it("surfaces HTTP error responses", async () => {
      stubFetch();
      fetchMock.mockResolvedValue(
        new Response("upstream unavailable", { status: 503 }),
      );

      const rpc = new StellarRpcClient({ url: rpcUrl, retries: 0 });
      await expect(rpc.request("getLatestLedger")).rejects.toThrow(/503/);
    });

    it("surfaces transport failures", async () => {
      stubFetch();
      fetchMock.mockRejectedValue(new TypeError("fetch failed"));

      const rpc = new StellarRpcClient({ url: rpcUrl, retries: 0 });
      await expect(rpc.request("getLatestLedger")).rejects.toThrow(/fetch failed/);
    });

    it("retries transient failures up to the configured limit", async () => {
      stubFetch();
      fetchMock
        .mockRejectedValueOnce(new TypeError("fetch failed"))
        .mockResolvedValueOnce(
          jsonResponse({ jsonrpc: "2.0", id: 1, result: { ok: true } }),
        );

      const rpc = new StellarRpcClient({ url: rpcUrl, retries: 1, retryDelayMs: 0 });
      const result = await rpc.request<{ ok: boolean }>("getLatestLedger");

      expect(result).toEqual({ ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("gives up after exhausting retries", async () => {
      stubFetch();
      fetchMock.mockRejectedValue(new TypeError("fetch failed"));

      const rpc = new StellarRpcClient({ url: rpcUrl, retries: 2, retryDelayMs: 0 });
      await expect(rpc.request("getLatestLedger")).rejects.toThrow(/fetch failed/);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("aborts requests that exceed the timeout", async () => {
      stubFetch();
      fetchMock.mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => {
              reject(new DOMException("The operation was aborted.", "AbortError"));
            });
          }),
      );

      const rpc = new StellarRpcClient({
        url: rpcUrl,
        timeoutMs: 10,
        retries: 0,
      });
      await expect(rpc.request("getLatestLedger")).rejects.toThrow(/abort/i);
    });

    it("rejects malformed JSON responses", async () => {
      stubFetch();
      fetchMock.mockResolvedValue(
        new Response("not json", {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );

      const rpc = new StellarRpcClient({ url: rpcUrl, retries: 0 });
      await expect(rpc.request("getLatestLedger")).rejects.toThrow();
    });

    it("rejects responses missing both result and error", async () => {
      stubFetch();
      fetchMock.mockResolvedValue(jsonResponse({ jsonrpc: "2.0", id: 1 }));

      const rpc = new StellarRpcClient({ url: rpcUrl, retries: 0 });
      await expect(rpc.request("getLatestLedger")).rejects.toThrow();
    });
  });
});
