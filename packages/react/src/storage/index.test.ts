// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  base64ToBytes,
  bytesToBase64,
  createEncryptedStorage,
  decryptString,
  encryptString,
  promisifyRequest,
} from "./index.js";

const CREDS = "device-secret";

type Req<T = unknown> = {
  result: T;
  error: unknown;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
  onupgradeneeded?: (() => void) | null;
  onblocked?: (() => void) | null;
};

function request<T>(result: T): Req<T> {
  const req: Req<T> = { result, error: null, onsuccess: null, onerror: null };
  queueMicrotask(() => req.onsuccess?.());
  return req;
}

/** Minimal in-memory IndexedDB covering the driver's usage. */
function installFakeIndexedDB() {
  const dbs = new Map<string, Map<string, Map<string, Record<string, unknown>>>>();
  const makeStore = (rows: Map<string, Record<string, unknown>>) => ({
    put: (row: Record<string, unknown>) => (rows.set(String(row.key), { ...row }), request(row.key)),
    get: (key: string) => request(rows.has(key) ? { ...rows.get(key) } : undefined),
    delete: (key: string) => (rows.delete(key), request(undefined)),
    clear: () => (rows.clear(), request(undefined)),
    getAll: () => request([...rows.values()].map((r) => ({ ...r }))),
  });
  const makeDb = (name: string) => {
    const stores = dbs.get(name)!;
    return {
      objectStoreNames: { contains: (s: string) => stores.has(s) },
      createObjectStore: (s: string) => (stores.set(s, new Map()), { createIndex: () => ({}) }),
      transaction: (s: string) => {
        const tx = {
          error: null,
          oncomplete: null as null | (() => void),
          onerror: null,
          onabort: null,
          objectStore: () => makeStore(stores.get(s)!),
        };
        setTimeout(() => tx.oncomplete?.(), 0);
        return tx;
      },
      close: vi.fn(),
    };
  };
  vi.stubGlobal("indexedDB", {
    open: (name: string) => {
      if (!dbs.has(name)) dbs.set(name, new Map());
      const req: Req = { result: makeDb(name), error: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  });
}

const open = (opts: Record<string, unknown> = {}) =>
  createEncryptedStorage({ deviceCredentials: CREDS, iterations: 1, dbName: `db-${Math.random()}`, ...opts });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("base64 helpers", () => {
  it("round-trips bytes", () => {
    const bytes = new Uint8Array([0, 1, 127, 255]);
    expect([...base64ToBytes(bytesToBase64(bytes))]).toEqual([...bytes]);
  });
});

describe("encryptString / decryptString", () => {
  it("round-trips plaintext", async () => {
    const enc = await encryptString("hello", CREDS, 1);
    expect(enc.ciphertext).not.toContain("hello");
    expect(await decryptString(enc.ciphertext, enc.iv, enc.salt, CREDS, 1)).toBe("hello");
  });

  it("fails with the wrong credentials", async () => {
    const enc = await encryptString("hello", CREDS, 1);
    await expect(decryptString(enc.ciphertext, enc.iv, enc.salt, "nope", 1)).rejects.toBeTruthy();
  });
});

describe("promisifyRequest", () => {
  it("resolves and rejects with the request outcome", async () => {
    const ok = { onsuccess: null, onerror: null, result: 1 } as unknown as IDBRequest<number>;
    const p = promisifyRequest(ok);
    ok.onsuccess!({} as Event);
    await expect(p).resolves.toBe(1);

    const bad = { onsuccess: null, onerror: null, error: new Error("x") } as unknown as IDBRequest;
    const q = promisifyRequest(bad);
    bad.onerror!({} as Event);
    await expect(q).rejects.toThrow("x");
  });
});

describe("createEncryptedStorage", () => {
  it("requires device credentials", async () => {
    await expect(createEncryptedStorage({ deviceCredentials: "" })).rejects.toThrow(/deviceCredentials/);
  });

  it("rejects when IndexedDB is unavailable (e.g. Safari private mode)", async () => {
    vi.stubGlobal("indexedDB", undefined);
    await expect(open()).rejects.toThrow(/IndexedDB is not available/);
  });

  it("rejects when the open request fails or is blocked", async () => {
    const failing = (event: "onerror" | "onblocked") => ({
      open: () => {
        const req: Req = { result: null, error: new Error("QuotaExceeded"), onsuccess: null, onerror: null };
        queueMicrotask(() => req[event]?.());
        return req;
      },
    });
    vi.stubGlobal("indexedDB", failing("onerror"));
    await expect(open()).rejects.toThrow("QuotaExceeded");
    vi.stubGlobal("indexedDB", failing("onblocked"));
    await expect(open()).rejects.toThrow(/blocked/);
  });

  it("stores, reads, lists, removes and clears encrypted values", async () => {
    installFakeIndexedDB();
    const driver = await open();
    await driver.set("wallet", { address: "GABC" });
    await driver.set("other", 2);
    expect(await driver.get("wallet")).toEqual({ address: "GABC" });
    expect(await driver.get("missing")).toBeUndefined();
    expect((await driver.keys()).sort()).toEqual(["other", "wallet"]);
    await driver.remove("other");
    expect(await driver.keys()).toEqual(["wallet"]);
    await driver.clear();
    expect(await driver.keys()).toEqual([]);
    await driver.close();
  });

  it("rejects empty keys", async () => {
    installFakeIndexedDB();
    const driver = await open();
    await expect(driver.set("", 1)).rejects.toThrow(/non-empty key/);
  });

  it("expires records by explicit and default TTL", async () => {
    installFakeIndexedDB();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    const driver = await open({ defaultTtlMs: 500 });
    await driver.set("a", 1);
    await driver.set("b", 2, { ttlMs: 10_000 });
    expect(await driver.get("a")).toBe(1);

    now.mockReturnValue(2_000);
    expect(await driver.keys()).toEqual(["b"]);
    expect(await driver.get("a")).toBeUndefined();
    expect(await driver.purgeExpired()).toBe(0);
  });

  it("purges expired records", async () => {
    installFakeIndexedDB();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    const driver = await open();
    await driver.set("old", 1, { ttlMs: 100 });
    await driver.set("forever", 2);
    now.mockReturnValue(5_000);
    expect(await driver.purgeExpired()).toBe(1);
    expect(await driver.keys()).toEqual(["forever"]);
  });
});
