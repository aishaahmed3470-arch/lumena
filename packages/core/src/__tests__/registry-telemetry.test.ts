import { describe, it, expect, vi } from "vitest";
import { InMemoryWalletRegistry, RedisWalletRegistry } from "../wallet/registry.js";
import {
  REDACTED,
  REDACTED_STELLAR_SECRET,
  isStellarSecretKey,
  isMnemonicPhrase,
  redactString,
  isSensitiveField,
  redact,
  DiagnosticsHook,
  createDiagnosticsHook,
  levelForStage,
} from "../telemetry.js";

const SECRET = "S" + "A".repeat(55);
const MNEMONIC = Array(12).fill("abandon").join(" ");

describe("InMemoryWalletRegistry", () => {
  it("registers, dedupes and returns a copy", () => {
    const r = new InMemoryWalletRegistry();
    r.register("GA");
    r.register("GB");
    r.register("GA");
    const list = r.list();
    expect(list).toEqual(["GA", "GB"]);
    list.push("GC");
    expect(r.list()).toEqual(["GA", "GB"]);
  });

  it("starts empty", () => {
    expect(new InMemoryWalletRegistry().list()).toEqual([]);
  });
});

describe("RedisWalletRegistry", () => {
  const makeRedis = () => ({
    sadd: vi.fn(async () => 1),
    smembers: vi.fn(async () => ["GA"]),
  });

  it("uses the default key", async () => {
    const redis = makeRedis();
    const r = new RedisWalletRegistry({ redis });
    await r.register("GA");
    expect(redis.sadd).toHaveBeenCalledWith("lumen:wallets", "GA");
    expect(await r.list()).toEqual(["GA"]);
    expect(redis.smembers).toHaveBeenCalledWith("lumen:wallets");
  });

  it("uses a custom key and propagates errors", async () => {
    const redis = makeRedis();
    redis.sadd.mockRejectedValueOnce(new Error("down"));
    const r = new RedisWalletRegistry({ redis, key: "custom" });
    await expect(r.register("GA")).rejects.toThrow("down");
    expect(redis.sadd).toHaveBeenCalledWith("custom", "GA");
  });
});

describe("telemetry redaction", () => {
  it("detects secrets and mnemonics", () => {
    expect(isStellarSecretKey(SECRET)).toBe(true);
    expect(isStellarSecretKey("G" + "A".repeat(55))).toBe(false);
    expect(isMnemonicPhrase(MNEMONIC)).toBe(true);
    expect(isMnemonicPhrase(Array(24).fill("word").join(" "))).toBe(true);
    expect(isMnemonicPhrase("only three words")).toBe(false);
  });

  it("redactString handles full, inline and clean strings", () => {
    expect(redactString(SECRET)).toBe(REDACTED_STELLAR_SECRET);
    expect(redactString(MNEMONIC)).toBe(REDACTED_STELLAR_SECRET);
    expect(redactString(`key=${SECRET}!`)).toBe(`key=${REDACTED_STELLAR_SECRET}!`);
    expect(redactString("hello")).toBe("hello");
  });

  it("isSensitiveField is case/separator insensitive", () => {
    expect(isSensitiveField("secretKey")).toBe(true);
    expect(isSensitiveField("API-KEY")).toBe(true);
    expect(isSensitiveField("access.token")).toBe(true);
    expect(isSensitiveField("amount")).toBe(false);
  });

  it("redact walks objects, arrays, maps, sets and handles cycles", () => {
    const date = new Date(0);
    const obj: any = {
      password: "p",
      nested: { mnemonic: MNEMONIC, memo: SECRET },
      list: [SECRET, 1],
      map: new Map<string, unknown>([["apiKey", "x"], ["ok", SECRET]]),
      set: new Set([SECRET]),
      when: date,
      fn: () => 1,
      n: 5,
      nil: null,
    };
    obj.self = obj;
    const out = redact(obj) as any;
    expect(out.password).toBe(REDACTED);
    expect(out.nested).toEqual({ mnemonic: REDACTED, memo: REDACTED_STELLAR_SECRET });
    expect(out.list).toEqual([REDACTED_STELLAR_SECRET, 1]);
    expect(out.map).toEqual({ apiKey: REDACTED, ok: REDACTED_STELLAR_SECRET });
    expect(out.set).toEqual([REDACTED_STELLAR_SECRET]);
    expect(out.when).toBe(date);
    expect(out.fn).toBeUndefined();
    expect(out.n).toBe(5);
    expect(out.nil).toBeNull();
    expect(out.self).toBe("[Circular]");
  });

  it("redact passes primitives through", () => {
    expect(redact(undefined)).toBeUndefined();
    expect(redact(3)).toBe(3);
    expect(redact(Symbol("s"))).toBeUndefined();
  });
});

describe("DiagnosticsHook", () => {
  const makeLogger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

  it("requires a logger", () => {
    expect(() => new DiagnosticsHook({} as any)).toThrow("requires a logger");
    expect(() => new DiagnosticsHook(undefined as any)).toThrow();
  });

  it("maps stages to levels", () => {
    expect(levelForStage("build")).toBe("debug");
    expect(levelForStage("sign")).toBe("debug");
    expect(levelForStage("submit")).toBe("info");
    expect(levelForStage("confirm")).toBe("info");
    expect(levelForStage("fail")).toBe("error");
    expect(levelForStage("other" as any)).toBe("info");
  });

  it("emits redacted transaction events at the right level", () => {
    const logger = makeLogger();
    const hook = createDiagnosticsHook({ logger, now: () => 0 });
    const ev = hook.transaction("fail", { correlationId: "c1", data: { secret: "s", fee: 1 } });
    expect(ev).toEqual({
      type: "transaction",
      stage: "fail",
      level: "error",
      timestamp: new Date(0).toISOString(),
      correlationId: "c1",
      data: { secret: REDACTED, fee: 1 },
    });
    expect(logger.error).toHaveBeenCalledWith("transaction:fail", ev);

    hook.transaction("build");
    expect(logger.debug).toHaveBeenCalledTimes(1);
    hook.transaction("submit");
    expect(logger.info).toHaveBeenCalledTimes(1);
  });

  it("skips redaction when disabled", () => {
    const logger = makeLogger();
    const hook = new DiagnosticsHook({ logger, redactSensitive: false });
    const ev = hook.transaction("confirm", { data: { secret: "s" } });
    expect(ev.data).toEqual({ secret: "s" });
  });

  it("emit redacts and dispatches warn/unknown levels", () => {
    const logger = makeLogger();
    const hook = new DiagnosticsHook({ logger });
    const base = { type: "transaction", stage: "submit", timestamp: "t" } as const;
    const out = hook.emit({ ...base, level: "warn", data: { password: "x" } } as any);
    expect(out.data).toEqual({ password: REDACTED });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    hook.emit({ ...base, level: "weird" } as any);
    expect(logger.info).toHaveBeenCalledTimes(1);
  });
});
