import { describe, it, expect, vi, beforeEach } from "vitest";

const verify = vi.fn();
vi.mock("snarkjs", () => ({ groth16: { verify: (...a: unknown[]) => verify(...a) } }));

import {
  verifyProof,
  encodeProofForMemo,
  decodeProofFromMemo,
  encodeProofForContract,
  MEMO_MAX_BYTES,
  type Groth16Proof,
  type Groth16VerificationKey,
} from "../crypto/zk.js";

const proof: Groth16Proof = {
  pi_a: ["1", "2", "1"],
  pi_b: [["3", "4"], ["5", "6"], ["1", "0"]],
  pi_c: ["7", "8", "1"],
};

const vkey: Groth16VerificationKey = {
  protocol: "groth16",
  curve: "bn128",
  nPublic: 1,
  vk_alpha_1: [],
  vk_beta_2: [],
  vk_gamma_2: [],
  vk_delta_2: [],
  IC: [[], []],
};

beforeEach(() => verify.mockReset());

describe("verifyProof", () => {
  it("returns true for a valid proof", async () => {
    verify.mockResolvedValue(true);
    await expect(verifyProof(vkey, ["42"], proof)).resolves.toBe(true);
    expect(verify).toHaveBeenCalledWith(vkey, ["42"], proof);
  });

  it("returns false when snarkjs rejects or throws", async () => {
    verify.mockResolvedValue(false);
    await expect(verifyProof(vkey, ["42"], proof)).resolves.toBe(false);
    verify.mockRejectedValue(new Error("bad"));
    await expect(verifyProof(vkey, ["42"], proof)).resolves.toBe(false);
  });

  it("short-circuits on malformed inputs without calling snarkjs", async () => {
    const cases: [any, any, any][] = [
      [{ ...vkey, IC: [[]] }, ["42"], proof],
      [null, ["42"], proof],
      [vkey, ["42"], { ...proof, pi_a: ["1"] }],
      [vkey, ["42"], { ...proof, pi_b: [["1"], ["2"], ["3"]] }],
      [vkey, "42", proof],
      [vkey, ["1", "2"], proof],
      [vkey, [""], proof],
      [vkey, [42], proof],
    ];
    for (const [k, s, p] of cases) {
      await expect(verifyProof(k, s, p)).resolves.toBe(false);
    }
    expect(verify).not.toHaveBeenCalled();
  });

  it("rejects malformed input quickly", async () => {
    const start = performance.now();
    for (let i = 0; i < 1000; i++) await verifyProof(vkey, [], proof);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("memo encoding", () => {
  it("throws when the encoded proof exceeds the memo limit", () => {
    expect(MEMO_MAX_BYTES).toBe(28);
    expect(() => encodeProofForMemo(proof, ["1"])).toThrow("exceeds memo limit");
  });

  it("validates inputs", () => {
    expect(() => encodeProofForMemo({} as any, [])).toThrow("invalid proof shape");
    expect(() => encodeProofForMemo(proof, "x" as any)).toThrow("must be an array");
  });

  it("decodes a valid memo payload", () => {
    const memo = Buffer.from(JSON.stringify({ p: proof, s: ["9"] })).toString("base64");
    expect(decodeProofFromMemo(memo)).toEqual({ proof, publicSignals: ["9"] });
  });

  it("rejects malformed memos", () => {
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");
    expect(() => decodeProofFromMemo("")).toThrow("non-empty");
    expect(() => decodeProofFromMemo("!!!notjson")).toThrow("failed to decode");
    expect(() => decodeProofFromMemo(b64({ p: proof }))).toThrow("malformed");
    expect(() => decodeProofFromMemo(b64({ p: { pi_a: [] }, s: [] }))).toThrow("invalid proof shape");
  });
});

describe("encodeProofForContract", () => {
  it("serialises proof bytes and public signal vec", () => {
    const [p, s] = encodeProofForContract(proof, ["10", "20"]);
    expect(p!.type).toBe("bytes");
    expect(new TextDecoder().decode(p!.value as Uint8Array)).toBe("1,2,1,3,4,5,6,1,0,7,8,1");
    expect(s!.type).toBe("vec");
    const vals = s!.value as { type: string; value: Uint8Array }[];
    expect(vals.map((v) => new TextDecoder().decode(v.value))).toEqual(["10", "20"]);
  });

  it("validates inputs", () => {
    expect(() => encodeProofForContract({} as any, [])).toThrow("invalid proof shape");
    expect(() => encodeProofForContract(proof, null as any)).toThrow("must be an array");
  });
});
