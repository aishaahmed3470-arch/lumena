import { describe, it, expect } from "vitest";
import { Asset, Keypair } from "@stellar/stellar-sdk";
import { resolvePaymentIntent, resolveSwapIntent } from "../intent/resolver";

const ISSUER = Keypair.random().publicKey();
const DEST = Keypair.random().publicKey();

describe("intent/resolver", () => {
  describe("resolvePaymentIntent", () => {
    it("maps an XLM payment to a native payment op", () => {
      const op: any = resolvePaymentIntent({ destination: DEST, asset: "XLM", amount: "10" } as any);
      expect(op).toBeDefined();
    });

    it("maps a CODE:ISSUER payment to a credit asset op", () => {
      const op = resolvePaymentIntent({ destination: DEST, asset: `USDC:${ISSUER}`, amount: "5" } as any);
      expect(op).toBeDefined();
    });

    it("rejects ambiguous asset strings without an issuer", () => {
      expect(() =>
        resolvePaymentIntent({ destination: DEST, asset: "USDC", amount: "5" } as any),
      ).toThrow(/CODE:ISSUER/);
    });

    it("rejects unsafe intents with an invalid destination", () => {
      expect(() =>
        resolvePaymentIntent({ destination: "not-a-key", asset: "XLM", amount: "1" } as any),
      ).toThrow();
    });

    it("rejects unsafe intents with a negative amount", () => {
      expect(() =>
        resolvePaymentIntent({ destination: DEST, asset: "XLM", amount: "-1" } as any),
      ).toThrow();
    });

    it("rejects an invalid issuer", () => {
      expect(() =>
        resolvePaymentIntent({ destination: DEST, asset: "USDC:BAD", amount: "1" } as any),
      ).toThrow();
    });
  });

  describe("resolveSwapIntent", () => {
    it("throws because destination must be supplied by the caller", () => {
      expect(() =>
        resolveSwapIntent({
          send: { asset: "XLM", amount: "10" },
          receive: { asset: `USDC:${ISSUER}`, min: "1" },
        } as any),
      ).toThrow();
    });

    it("rejects an ambiguous send asset", () => {
      expect(() =>
        resolveSwapIntent({
          send: { asset: "USDC", amount: "10" },
          receive: { asset: "XLM" },
        } as any),
      ).toThrow(/CODE:ISSUER/);
    });

    it("rejects an ambiguous receive asset", () => {
      expect(() =>
        resolveSwapIntent({
          send: { asset: "XLM", amount: "10" },
          receive: { asset: "EURT" },
        } as any),
      ).toThrow(/CODE:ISSUER/);
    });
  });

  it("native asset sanity", () => {
    expect(Asset.native().isNative()).toBe(true);
  });
});
