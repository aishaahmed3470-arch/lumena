import { describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { Sep38Client, Sep38RequestError, Sep38ValidationError, computeConversion } from "../stellar/sep38.js";

const ISSUER = Keypair.random().publicKey();
const USDC = `stellar:USDC:${ISSUER}`;
const USD = "iso4217:USD";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function make(fetchImpl: ReturnType<typeof vi.fn>, extra: Record<string, unknown> = {}) {
  return new Sep38Client({ baseUrl: "https://anchor.example.com/", fetch: fetchImpl as any, retry: { maxAttempts: 1 }, ...extra } as any);
}

describe("stellar/sep38", () => {
  describe("computeConversion", () => {
    it("computes sell and buy sides", () => {
      expect(computeConversion("0.5", "10", "sell")).toEqual({ price: "0.5", sell_amount: "10", buy_amount: "5" });
      expect(computeConversion("4", "10", "buy")).toEqual({ price: "4", sell_amount: "2.5", buy_amount: "10" });
    });

    it("validates inputs", () => {
      expect(() => computeConversion("0", "1", "sell")).toThrow(Sep38ValidationError);
      expect(() => computeConversion("1", "-1", "sell")).toThrow(/Invalid amount/);
      expect(() => computeConversion("1", "", "buy")).toThrow(/Missing required parameter: amount/);
      expect(() => computeConversion("1", "1", "x" as any)).toThrow(/Invalid conversion side/);
    });
  });

  describe("constructor", () => {
    it("requires baseUrl", () => {
      expect(() => new Sep38Client({} as any)).toThrow(/baseUrl/);
    });
  });

  describe("getPrices", () => {
    it("builds the query and returns buy_assets", async () => {
      const f = vi.fn().mockResolvedValue(json({ buy_assets: [{ asset: USD, price: "1" }] }));
      const prices = await make(f, { authToken: "tok" }).getPrices({ sell_asset: USDC, buy_asset: USD, sell_amount: "10", context: "sep31", country_code: "US" } as any);
      expect(prices).toHaveLength(1);
      const [url, init] = f.mock.calls[0];
      expect(url).toContain("https://anchor.example.com/sep38/prices?");
      expect(url).toContain("sell_amount=10");
      expect(url).toContain("context=sep31");
      expect(init.headers.Authorization).toBe("Bearer tok");
      expect(init.body).toBeUndefined();
    });

    it("defaults to empty list", async () => {
      const f = vi.fn().mockResolvedValue(json({}));
      expect(await make(f).getPrices({ sell_asset: USDC, buy_asset: USD, buy_amount: "1" } as any)).toEqual([]);
    });

    it("validates params", async () => {
      const c = make(vi.fn());
      await expect(c.getPrices(undefined as any)).rejects.toThrow(/params/);
      await expect(c.getPrices({ sell_asset: "bad", buy_asset: USD } as any)).rejects.toThrow(/Invalid asset identifier/);
      await expect(c.getPrices({ sell_asset: USDC } as any)).rejects.toThrow(/buy_asset/);
      await expect(c.getPrices({ sell_asset: USDC, buy_asset: USD, sell_amount: "1", buy_amount: "1" } as any)).rejects.toThrow(/Only one/);
      await expect(c.getPrices({ sell_asset: USDC, buy_asset: USD, sell_amount: "abc" } as any)).rejects.toThrow(/Invalid amount/);
    });
  });

  describe("getQuote", () => {
    it("fetches a quote by id", async () => {
      const f = vi.fn().mockResolvedValue(json({ id: "q 1" }));
      expect(await make(f).getQuote("q 1")).toEqual({ id: "q 1" });
      expect(f.mock.calls[0][0]).toBe("https://anchor.example.com/sep38/quote/q%201");
    });

    it("validates id", async () => {
      await expect(make(vi.fn()).getQuote("")).rejects.toThrow(/id/);
      await expect(make(vi.fn()).getQuote(5 as any)).rejects.toThrow(/must be a string/);
    });
  });

  describe("postQuote", () => {
    const base = { sell_asset: USDC, buy_asset: USD, sell_amount: "10", context: "sep6" };

    it("posts a JSON body", async () => {
      const f = vi.fn().mockResolvedValue(json({ id: "q" }));
      await make(f).postQuote({ ...base, expire_after: "2030-01-01T00:00:00Z", country_code: "US", sell_delivery_method: "a", buy_delivery_method: "b" } as any);
      const [, init] = f.mock.calls[0];
      expect(init.method).toBe("POST");
      expect(init.headers["Content-Type"]).toBe("application/json");
      expect(JSON.parse(init.body)).toMatchObject({ sell_amount: "10", context: "sep6", country_code: "US", buy_delivery_method: "b" });
    });

    it("validates request", async () => {
      const c = make(vi.fn());
      await expect(c.postQuote(undefined as any)).rejects.toThrow(/request/);
      await expect(c.postQuote({ ...base, buy_amount: "1" } as any)).rejects.toThrow(/both were given/);
      await expect(c.postQuote({ ...base, sell_amount: undefined } as any)).rejects.toThrow(/neither was given/);
      await expect(c.postQuote({ ...base, context: "" } as any)).rejects.toThrow(/context/);
    });
  });

  describe("error handling", () => {
    const params = { sell_asset: USDC, buy_asset: USD } as any;

    it("wraps HTTP errors with anchor message", async () => {
      const f = vi.fn().mockResolvedValue(json({ error: "bad asset" }, 400));
      const err = await make(f).getPrices(params).catch((e) => e);
      expect(err).toBeInstanceOf(Sep38RequestError);
      expect(err.status).toBe(400);
      expect(err.message).toMatch(/bad asset/);
      expect(err.body).toEqual({ error: "bad asset" });
    });

    it("uses generic message for non-JSON error bodies", async () => {
      const f = vi.fn().mockResolvedValue(new Response("<html>", { status: 502 }));
      const err = await make(f).getPrices(params).catch((e) => e);
      expect(err.message).toMatch(/Request failed with status 502/);
      expect(err.body).toBe("<html>");
    });

    it("wraps network errors / timeouts with status 0", async () => {
      const f = vi.fn().mockRejectedValue(new Error("ETIMEDOUT"));
      const err = await make(f).getQuote("q").catch((e) => e);
      expect(err).toBeInstanceOf(Sep38RequestError);
      expect(err.status).toBe(0);
      expect(err.message).toMatch(/Network error.*ETIMEDOUT/);
    });

    it("rethrows raw error when aborted", async () => {
      const ctrl = new AbortController();
      const f = vi.fn().mockImplementation(async () => {
        ctrl.abort();
        throw new DOMException("aborted", "AbortError");
      });
      await expect(make(f).getQuote("q", ctrl.signal)).rejects.not.toBeInstanceOf(Sep38RequestError);
    });

    it("returns malformed JSON success bodies as text", async () => {
      const f = vi.fn().mockResolvedValue(new Response("not json", { status: 200 }));
      expect(await make(f).getQuote("q")).toBe("not json");
    });

    it("retries when configured", async () => {
      const f = vi.fn().mockRejectedValueOnce(new Error("blip")).mockResolvedValueOnce(json({ id: "q" }));
      const c = make(f, { retry: { maxAttempts: 2, baseDelay: 1, jitter: 0 } });
      expect(await c.getQuote("q")).toEqual({ id: "q" });
      expect(f).toHaveBeenCalledTimes(2);
    });
  });
});
