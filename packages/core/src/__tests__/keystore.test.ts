import { describe, it, expect } from "vitest";
import {
  encryptKeypair,
  encryptKeystore,
  decryptKeypair,
  decryptKeystore,
  decryptKeypairWithUpgrade,
  upgradeKeystore,
  exportKeystore,
  importKeystore,
  parseKeystoreEnvelope,
  validateKdfParams,
  KeystoreError,
  KDF_FLOOR,
} from "../keys/keystore";

const SECRET = "SBGWSG6BTNCKCOB3DIFBGCVMUPQFYPA2G4O34RMTB343OYPXU5DJDVMN";
const PASS = "correct horse battery staple";
const FAST = { kdf: "pbkdf2" as const, pbkdf2: { iterations: 100_000 } };

async function code(p: Promise<unknown> | (() => unknown)) {
  try {
    await (typeof p === "function" ? p() : p);
  } catch (e) {
    expect(e).toBeInstanceOf(KeystoreError);
    return (e as KeystoreError).code;
  }
  throw new Error("expected KeystoreError");
}

describe("keys/keystore", () => {
  it("round-trips encrypt/decrypt", async () => {
    const env = await encryptKeypair(SECRET, PASS, { ...FAST, publicKey: "GABC", createdAt: "2026-01-01T00:00:00.000Z" });
    expect(env).toMatchObject({ version: 2, kdf: "pbkdf2", cipher: "aes-256-gcm", publicKey: "GABC" });
    expect(env.ciphertext).not.toContain(SECRET);
    expect(await decryptKeypair(env, PASS)).toBe(SECRET);
    expect(await decryptKeystore(await encryptKeystore(SECRET, PASS, FAST), PASS)).toBe(SECRET);
  });

  it("uses random salt and iv", async () => {
    const a = await encryptKeypair(SECRET, PASS, FAST);
    const b = await encryptKeypair(SECRET, PASS, FAST);
    expect(a.salt).not.toBe(b.salt);
    expect(a.iv).not.toBe(b.iv);
  });

  it("rejects the wrong password", async () => {
    const env = await encryptKeypair(SECRET, PASS, FAST);
    expect(await code(decryptKeypair(env, "wrong"))).toBe("INVALID_PASSPHRASE");
  });

  it("detects ciphertext tampering", async () => {
    const env = await encryptKeypair(SECRET, PASS, FAST);
    const bytes = Buffer.from(env.ciphertext, "base64");
    bytes[0] ^= 0xff;
    expect(await code(decryptKeypair({ ...env, ciphertext: bytes.toString("base64") }, PASS))).toBe(
      "INVALID_PASSPHRASE",
    );
  });

  it("detects salt / iv tampering", async () => {
    const env = await encryptKeypair(SECRET, PASS, FAST);
    expect(await code(decryptKeypair({ ...env, salt: Buffer.alloc(8).toString("base64") }, PASS))).toBe("INVALID_ENVELOPE");
    expect(await code(decryptKeypair({ ...env, iv: Buffer.alloc(8).toString("base64") }, PASS))).toBe("INVALID_ENVELOPE");
  });

  it("validates encrypt inputs", async () => {
    expect(await code(encryptKeypair("", PASS, FAST))).toBe("INVALID_ENVELOPE");
    expect(await code(encryptKeypair(SECRET, "", FAST))).toBe("INVALID_PASSPHRASE");
    expect(await code(encryptKeypair(SECRET, PASS, { kdf: "pbkdf2", pbkdf2: { iterations: 1000 } }))).toBe(
      "INVALID_KDF_PARAMS",
    );
  });

  it("validates envelopes", async () => {
    const env = await encryptKeypair(SECRET, PASS, FAST);
    expect(await code(decryptKeypair({ ...env, version: 9 } as any, PASS))).toBe("UNSUPPORTED_VERSION");
    expect(await code(decryptKeypair({ ...env, kdf: "scrypt" } as any, PASS))).toBe("UNSUPPORTED_KDF");
    expect(await code(decryptKeypair({ ...env, cipher: "aes-128-cbc" } as any, PASS))).toBe("UNSUPPORTED_CIPHER");
    expect(await code(decryptKeypair(null as any, PASS))).toBe("INVALID_ENVELOPE");
    expect(await code(decryptKeypair(env, ""))).toBe("INVALID_PASSPHRASE");
  });

  it("validateKdfParams enforces floor", () => {
    expect(() => validateKdfParams({ ...KDF_FLOOR })).not.toThrow();
    expect(() => validateKdfParams(null as any)).toThrow(KeystoreError);
    expect(() => validateKdfParams({ memory: 0, iterations: 1, parallelism: 1 })).toThrow(/Invalid/);
    let err: KeystoreError | undefined;
    try {
      validateKdfParams({ memory: 1024, iterations: 1, parallelism: 1 });
    } catch (e) {
      err = e as KeystoreError;
    }
    expect(err?.code).toBe("WEAK_KDF_PARAMS");
  });

  it("upgrades weak envelopes", async () => {
    const env = await encryptKeypair(SECRET, PASS, FAST);
    const res = await decryptKeypairWithUpgrade(env, PASS);
    expect(res.secret).toBe(SECRET);
    expect(res.upgraded).toBe(true);
    expect(await decryptKeypair(await upgradeKeystore(env, PASS), PASS)).toBe(SECRET);
  });

  it("exports and imports JSON", async () => {
    const env = await encryptKeypair(SECRET, PASS, FAST);
    const json = exportKeystore(env);
    expect(parseKeystoreEnvelope(json)).toEqual(env);
    expect(await importKeystore(json, PASS)).toBe(SECRET);
    expect(() => parseKeystoreEnvelope("{not json")).toThrow(KeystoreError);
    expect(await code(importKeystore("", PASS))).toBe("INVALID_ENVELOPE");
    expect(await code(importKeystore("[]", PASS))).toBe("INVALID_ENVELOPE");
  });
});
