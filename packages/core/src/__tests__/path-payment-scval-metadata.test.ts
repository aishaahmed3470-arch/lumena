import { describe, it, expect, vi } from "vitest";
import { Account, Asset, Keypair, Networks, xdr } from "@stellar/stellar-sdk";
import { pathPayment, pathPaymentStrictReceive, findPaths } from "../stellar/path-payment.js";
import {
  sc,
  toScVal,
  fromScVal,
  toBytes32Buffer,
  normalizePrice,
  fromBytes32ScVal,
  fromPriceScVal,
} from "../soroban/scval.js";
import {
  extractCustomSection,
  parseContractMeta,
  parseContractSpec,
  generateTypeScript,
} from "../soroban/metadata.js";

const issuer = Keypair.random().publicKey();
const USDC = new Asset("USDC", issuer);

function mockClient(successful = true) {
  const submitTransaction = vi.fn(async () => ({ successful, hash: "abc123" }));
  const call = vi.fn(async () => ({
    records: [
      { path: [{ asset_code: "USDC", asset_issuer: issuer }], source_amount: "10.5" },
      { path: [], source_amount: "11" },
    ],
  }));
  const client = {
    networkPassphrase: Networks.TESTNET,
    horizon: {
      loadAccount: vi.fn(async (pk: string) => new Account(pk, "1")),
      submitTransaction,
      strictReceivePaths: vi.fn(() => ({ call })),
    },
  } as any;
  return { client, submitTransaction };
}

function baseOpts(client: any) {
  return {
    client,
    sourceKeypair: Keypair.random(),
    destination: Keypair.random().publicKey(),
    sendAsset: Asset.native(),
    sendAmount: "10",
    destAsset: USDC,
    destMin: "9.5",
  };
}

describe("path payments", () => {
  it("pathPayment builds a signed strict-send operation", async () => {
    const { client, submitTransaction } = mockClient();
    const opts = baseOpts(client);
    await expect(pathPayment(opts)).resolves.toEqual({ hash: "abc123" });
    const tx = (submitTransaction.mock.calls[0] as any[])[0];
    const op = tx.operations[0];
    expect(op.type).toBe("pathPaymentStrictSend");
    expect(op.sendAmount).toBe("10.0000000");
    expect(op.destMin).toBe("9.5000000");
    expect(op.path).toEqual([]);
    expect(tx.signatures).toHaveLength(1);
  });

  it("pathPayment throws when submission is unsuccessful", async () => {
    const { client } = mockClient(false);
    await expect(pathPayment(baseOpts(client))).rejects.toThrow("Path payment failed: abc123");
  });

  it("pathPaymentStrictReceive maps sendMax/destAmount and path", async () => {
    const { client, submitTransaction } = mockClient();
    await pathPaymentStrictReceive({ ...baseOpts(client), path: [USDC] });
    const op = (submitTransaction.mock.calls[0] as any[])[0].operations[0];
    expect(op.type).toBe("pathPaymentStrictReceive");
    expect(op.sendMax).toBe("10.0000000");
    expect(op.destAmount).toBe("9.5000000");
    expect(op.path).toHaveLength(1);
  });

  it("pathPaymentStrictReceive throws on failure", async () => {
    const { client } = mockClient(false);
    await expect(pathPaymentStrictReceive(baseOpts(client))).rejects.toThrow(
      "Strict receive path payment failed",
    );
  });

  it("findPaths maps horizon records", async () => {
    const { client } = mockClient();
    const res = await findPaths(client, "GSRC", USDC, "5");
    expect(client.horizon.strictReceivePaths).toHaveBeenCalledWith("GSRC", USDC, "5");
    expect(res).toEqual([
      { path: [`USDC:${issuer}`], source_amount: "10.5" },
      { path: [], source_amount: "11" },
    ]);
  });
});

describe("sc builders and ScVal round-trips", () => {
  const addr = Keypair.random().publicKey();

  it.each([
    ["i32", -5, -5],
    ["u32", 7, 7],
    ["i64", -9n, -9n],
    ["u64", 9n, 9n],
    ["i128", -(2n ** 100n), -(2n ** 100n)],
    ["u128", 2n ** 100n, 2n ** 100n],
  ] as const)("round-trips %s", (type, input, expected) => {
    expect(fromScVal((sc as any)[type](input))).toBe(expected);
  });

  it("rejects out-of-range integers", () => {
    expect(() => sc.u32(-1)).toThrow();
    expect(() => sc.i32(2 ** 31)).toThrow();
    expect(() => sc.u64(-1n)).toThrow();
  });

  it("round-trips address, symbol, bool, bytes, vec, map", () => {
    expect(fromScVal(sc.address(addr))).toBe(addr);
    expect(fromScVal(sc.symbol("hello"))).toBe("hello");
    expect(fromScVal(toScVal(true))).toBe(true);
    expect(fromScVal(toScVal(Buffer.from([1, 2])))).toEqual(new Uint8Array([1, 2]));
    expect(fromScVal(xdr.ScVal.scvVec([sc.u32(1), sc.u32(2)]))).toEqual([1, 2]);
    expect(fromScVal(sc.map([{ key: sc.symbol("a"), val: sc.u32(1) }]))).toEqual({ a: 1 });
  });

  it("returns a Map for non-string keys", () => {
    const m = fromScVal(sc.map([{ key: sc.u32(1), val: sc.symbol("x") }]));
    expect(m).toBeInstanceOf(Map);
    expect(m.get(1)).toBe("x");
  });

  it("validates address and symbol input", () => {
    expect(() => sc.address("")).toThrow("non-empty");
    expect(() => sc.address("not-an-address")).toThrow("invalid Stellar address");
    expect(() => sc.symbol("")).toThrow("non-empty");
  });

  it("toScVal infers types", () => {
    expect(toScVal(5).switch()).toBe(xdr.ScValType.scvI32());
    expect(toScVal(5.7).switch()).toBe(xdr.ScValType.scvI128());
    expect(toScVal(5n).switch()).toBe(xdr.ScValType.scvI128());
    expect(toScVal(addr).switch()).toBe(xdr.ScValType.scvAddress());
    expect(toScVal("plain").switch()).toBe(xdr.ScValType.scvString());
    const existing = sc.u32(1);
    expect(toScVal(existing)).toBe(existing);
  });

  it("toScVal honours explicit and wrapped types", () => {
    expect(toScVal(3, "u64").switch()).toBe(xdr.ScValType.scvU64());
    expect(toScVal({ type: "symbol", value: "abc" } as any).switch()).toBe(
      xdr.ScValType.scvSymbol(),
    );
    expect(toScVal(10, "timepoint").switch()).toBe(xdr.ScValType.scvU64());
    expect(fromScVal(toScVal("ab".repeat(32), "bytes32"))).toHaveLength(32);
  });

  it("encodes and decodes price structs", () => {
    const v = toScVal({ price: 100n, timestamp: 5n }, "price");
    expect(fromPriceScVal(v)).toEqual({ price: 100n, timestamp: 5n });
    const tuple = xdr.ScVal.scvVec([sc.i128(1n), sc.u64(2n)]);
    expect(fromPriceScVal(tuple)).toEqual({ price: 1n, timestamp: 2n });
    expect(() => fromPriceScVal(xdr.ScVal.scvVec([sc.i128(1n)]))).toThrow();
    expect(() => fromPriceScVal(sc.map([{ key: sc.symbol("price"), val: sc.i128(1n) }]))).toThrow();
  });

  it("fromScVal unwraps envelopes and passes through non-ScVals", () => {
    expect(fromScVal(null)).toBeNull();
    expect(fromScVal({ retval: sc.u32(4) })).toBe(4);
    expect(fromScVal({ result: { retval: sc.u32(5) } })).toBe(5);
    expect(fromScVal(42)).toBe(42);
  });
});

describe("bytes32 and price helpers", () => {
  it("toBytes32Buffer accepts hex, 0x-hex, Buffer and Uint8Array", () => {
    const hex = "ab".repeat(32);
    expect(toBytes32Buffer(hex)).toHaveLength(32);
    expect(toBytes32Buffer("0x" + hex)).toHaveLength(32);
    expect(toBytes32Buffer(Buffer.alloc(32))).toHaveLength(32);
    expect(toBytes32Buffer(new Uint8Array(32))).toHaveLength(32);
  });

  it("toBytes32Buffer rejects bad input", () => {
    expect(() => toBytes32Buffer("zz")).toThrow("Invalid");
    expect(() => toBytes32Buffer("abc")).toThrow("Invalid");
    expect(() => toBytes32Buffer("ab")).toThrow("Expected 32 bytes");
    expect(() => toBytes32Buffer(5)).toThrow("Unsupported");
  });

  it("fromBytes32ScVal decodes hex and validates", () => {
    const hex = "cd".repeat(32);
    expect(fromBytes32ScVal(xdr.ScVal.scvBytes(Buffer.from(hex, "hex")))).toBe(hex);
    expect(() => fromBytes32ScVal(sc.u32(1))).toThrow("Expected scvBytes");
    expect(() => fromBytes32ScVal(xdr.ScVal.scvBytes(Buffer.alloc(3)))).toThrow("Expected 32");
  });

  it("normalizePrice handles tuples, objects and errors", () => {
    expect(normalizePrice([1, 2])).toEqual({ price: 1n, timestamp: 2n });
    expect(normalizePrice({ price: "3", timestamp: 4 })).toEqual({ price: 3n, timestamp: 4n });
    expect(() => normalizePrice([1])).toThrow();
    expect(() => normalizePrice({ price: 1 })).toThrow();
    expect(() => normalizePrice("x")).toThrow();
  });
});

function wasmWithSection(name: string, payload: number[]): Uint8Array {
  const nameBytes = [...new TextEncoder().encode(name)];
  const body = [nameBytes.length, ...nameBytes, ...payload];
  return new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    // a non-custom section (type section, empty) to be skipped
    0x01, 0x01, 0x00,
    0x00, body.length, ...body,
  ]);
}

describe("contract metadata", () => {
  it("extractCustomSection finds a named section", () => {
    const wasm = wasmWithSection("foo", [1, 2, 3]);
    expect(Array.from(extractCustomSection(wasm, "foo")!)).toEqual([1, 2, 3]);
    expect(extractCustomSection(wasm.buffer as ArrayBuffer, "bar")).toBeNull();
  });

  it("extractCustomSection rejects invalid headers", () => {
    expect(() => extractCustomSection(new Uint8Array(8), "foo")).toThrow("invalid WASM");
  });

  it("parseContractMeta decodes the interface version", () => {
    const wasm = wasmWithSection("contractenvmetav0", [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 2]);
    expect(parseContractMeta(wasm)).toEqual({ interfaceVersion: (1n << 32n) | 2n });
  });

  it("parseContractMeta returns null for absent, short or unknown sections", () => {
    expect(parseContractMeta(wasmWithSection("other", []))).toBeNull();
    expect(parseContractMeta(wasmWithSection("contractenvmetav0", [0, 0]))).toBeNull();
    expect(
      parseContractMeta(wasmWithSection("contractenvmetav0", [0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 0])),
    ).toBeNull();
  });

  it("parseContractSpec returns null when absent and empty spec when empty", () => {
    expect(parseContractSpec(wasmWithSection("other", []))).toBeNull();
    expect(parseContractSpec(wasmWithSection("contractspecv0", []))).toEqual({
      functions: [],
      types: [],
    });
  });

  it("generateTypeScript emits types and function wrappers", () => {
    const out = generateTypeScript(
      {
        types: [
          { name: "Point", kind: "struct", doc: "A point", fields: [{ name: "x", type: "u32" }] },
          { name: "Color", kind: "enum", variants: [{ name: "Red", value: 0 }] },
          { name: "Shape", kind: "union", variants: [{ name: "Circle" }] },
        ],
        functions: [
          { name: "get_point", doc: "Get it", inputs: [{ name: "id", type: "u64" }], outputs: [{ type: "bool" }] },
          { name: "reset", inputs: [], outputs: [] },
        ],
      },
      "CABC",
    );
    expect(out).toContain("// Contract: CABC");
    expect(out).toContain("export interface Point {");
    expect(out).toContain("x: number;");
    expect(out).toContain("Red = 0,");
    expect(out).toContain("| { kind: 'Circle' }");
    expect(out).toContain("export async function getPoint(client: ContractClient, contractId: string, id: bigint): Promise<boolean>");
    expect(out).toContain("export async function reset(client: ContractClient, contractId: string): Promise<void>");
    expect(out).toContain("method: 'reset', args: []");
  });
});
