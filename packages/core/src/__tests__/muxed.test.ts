import { describe, expect, it } from "vitest";
import { Asset, Keypair, StrKey } from "@stellar/stellar-sdk";
import {
  buildMuxedPayment,
  decodeMuxedAddress,
  encodeMuxedAddress,
  isMuxedAddress,
  isPolicyAllowed,
  isPolicyDenied,
  resolveBasePublicKey,
} from "../stellar/muxed.js";

const G = Keypair.random().publicKey();
const OTHER = Keypair.random().publicKey();
const MAX_U64 = 2n ** 64n - 1n;

describe("stellar/muxed", () => {
  const M = encodeMuxedAddress(G, 42n);

  it("detects muxed addresses", () => {
    expect(isMuxedAddress(M)).toBe(true);
    expect(isMuxedAddress(G)).toBe(false);
    expect(isMuxedAddress("M123")).toBe(false);
  });

  it.each([0n, 1n, 42n, 2n ** 32n, MAX_U64])("round-trips memo id %s", (id) => {
    const m = encodeMuxedAddress(G, id);
    expect(m.startsWith("M")).toBe(true);
    expect(decodeMuxedAddress(m)).toEqual({ basePublicKey: G, memoId: id });
  });

  it("produces distinct addresses per id and per account", () => {
    expect(encodeMuxedAddress(G, 1n)).not.toBe(encodeMuxedAddress(G, 2n));
    expect(encodeMuxedAddress(G, 1n)).not.toBe(encodeMuxedAddress(OTHER, 1n));
  });

  it("matches the SDK StrKey encoding", () => {
    const raw = Buffer.alloc(40);
    raw.writeBigUInt64BE(7n, 0);
    StrKey.decodeEd25519PublicKey(G).copy(raw, 8);
    const expected = StrKey.encodeMed25519PublicKey(raw);
    expect(encodeMuxedAddress(G, 7n)).toBe(expected);
    expect(decodeMuxedAddress(expected).memoId).toBe(7n);
  });

  it("rejects invalid base keys on encode", () => {
    expect(() => encodeMuxedAddress("GINVALID", 1n)).toThrow(/invalid G-address/);
    expect(() => encodeMuxedAddress(M, 1n)).toThrow(/invalid G-address/);
  });

  it("rejects non-muxed or corrupt input on decode", () => {
    expect(() => decodeMuxedAddress(G)).toThrow(/not a muxed M-address/);
    const corrupt = M.slice(0, -1) + (M.endsWith("A") ? "B" : "A");
    expect(() => decodeMuxedAddress(corrupt)).toThrow(/failed to decode/);
  });

  it("resolves base public keys", () => {
    expect(resolveBasePublicKey(G)).toBe(G);
    expect(resolveBasePublicKey(M)).toBe(G);
    expect(() => resolveBasePublicKey("nope")).toThrow(/not a valid G- or M-address/);
  });

  describe("buildMuxedPayment", () => {
    const asset = Asset.native();

    it("builds payment to a G-address without memo id", () => {
      const r = buildMuxedPayment({ destination: G, asset, amount: "10" });
      expect(r.resolvedBaseKey).toBe(G);
      expect(r.memoId).toBeUndefined();
      expect(r.operation).toBeDefined();
    });

    it("embeds memo id for M-address destinations (no separate memo needed)", () => {
      const r = buildMuxedPayment({ destination: M, asset, amount: "10", sourceAccount: OTHER });
      expect(r.resolvedBaseKey).toBe(G);
      expect(r.memoId).toBe(42n);
    });

    it("rejects invalid destinations", () => {
      expect(() => buildMuxedPayment({ destination: "GBAD", asset, amount: "1" })).toThrow(/invalid destination/);
    });
  });

  describe("policy helpers", () => {
    it("matches sub-accounts against base key lists", () => {
      expect(isPolicyAllowed(M, [G])).toBe(true);
      expect(isPolicyAllowed(M, new Set([OTHER]))).toBe(false);
      expect(isPolicyDenied(encodeMuxedAddress(G, 99n), new Set([G]))).toBe(true);
      expect(isPolicyDenied(G, [OTHER])).toBe(false);
    });

    it("throws for invalid addresses", () => {
      expect(() => isPolicyAllowed("bad", [G])).toThrow();
      expect(() => isPolicyDenied("bad", [G])).toThrow();
    });
  });
});
