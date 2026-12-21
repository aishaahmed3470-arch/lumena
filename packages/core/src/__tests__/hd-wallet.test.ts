import { describe, it, expect, vi } from "vitest";
import { HdWallet, mnemonicToSeed, DEFAULT_GAP_LIMIT } from "../keys/hd-wallet";

// SEP-0005 test vector 1
const MNEMONIC = "illness spike retreat truth genius clock brain pass fit cave bargain toe";
const ACCOUNT0 = "GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6";
const ACCOUNT0_SECRET = "SBGWSG6BTNCKCOB3DIFBGCVMUPQFYPA2G4O34RMTB343OYPXU5DJDVMN";
const ACCOUNT1 = "GBAW5XGWORWVFE2XTJYDTLDHXTY2Q2MO73HYCGB3XMFMQ562Q2W2GJQX";

describe("keys/hd-wallet", () => {
  it("mnemonicToSeed yields 64 bytes and depends on passphrase", async () => {
    const a = await mnemonicToSeed(MNEMONIC);
    const b = await mnemonicToSeed(MNEMONIC, "pw");
    expect(a.byteLength).toBe(64);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
  });

  it("derives SEP-0005 vectors", async () => {
    const w = await HdWallet.fromMnemonic(MNEMONIC);
    const a0 = await w.deriveAccount(0);
    expect(a0.publicKey).toBe(ACCOUNT0);
    expect(a0.keypair.secret()).toBe(ACCOUNT0_SECRET);
    expect(a0.path).toBe("m/44'/148'/0'");
    expect((await w.deriveAccount(1)).publicKey).toBe(ACCOUNT1);
  });

  it("fromSeed matches fromMnemonic", async () => {
    const w = HdWallet.fromSeed(await mnemonicToSeed(MNEMONIC));
    expect((await w.deriveAccount(0)).publicKey).toBe(ACCOUNT0);
  });

  it("validates constructor inputs", async () => {
    await expect(HdWallet.fromMnemonic("too short")).rejects.toThrow(/12 words/);
    await expect(HdWallet.fromMnemonic("")).rejects.toThrow(/12 words/);
    expect(() => HdWallet.fromSeed(new Uint8Array(32))).toThrow(/64 bytes/);
  });

  it("builds and parses paths", () => {
    expect(HdWallet.buildPath(5)).toBe("m/44'/148'/5'");
    expect(HdWallet.parsePath(" m/44'/148'/7' ")).toBe(7);
    expect(() => HdWallet.parsePath("m/44'/0'/0'")).toThrow(/invalid Stellar/);
    expect(() => HdWallet.buildPath(-1)).toThrow(/non-negative/);
    expect(() => HdWallet.buildPath(1.5)).toThrow(/non-negative/);
  });

  it("derives from path and lists accounts", async () => {
    const w = await HdWallet.fromMnemonic(MNEMONIC);
    expect((await w.deriveAccountFromPath("m/44'/148'/1'")).publicKey).toBe(ACCOUNT1);
    const list = await w.listDerivedAccounts(2);
    expect(list.map((a) => a.publicKey)).toEqual([ACCOUNT0, ACCOUNT1]);
    await expect(w.listDerivedAccounts(0)).rejects.toThrow(/positive integer/);
    await expect(w.deriveAccount(-1)).rejects.toThrow(/non-negative/);
  });

  describe("discoverAccounts", () => {
    it("stops after gap limit and returns used accounts", async () => {
      const w = await HdWallet.fromMnemonic(MNEMONIC);
      const used = new Set([ACCOUNT0, ACCOUNT1]);
      const loadAccount = vi.fn(async (pk: string) => {
        if (!used.has(pk)) throw new Error("404");
        return {};
      });
      const res = await w.discoverAccounts({ gapLimit: 2, horizon: { loadAccount } });
      expect(res.accounts.map((a) => a.publicKey)).toEqual([ACCOUNT0, ACCOUNT1]);
      expect(res.highestUsedIndex).toBe(1);
      expect(res.gapLimit).toBe(2);
      expect(loadAccount).toHaveBeenCalledTimes(4);
    });

    it("returns -1 when nothing is used", async () => {
      const w = await HdWallet.fromMnemonic(MNEMONIC);
      const res = await w.discoverAccounts({
        gapLimit: 1,
        horizon: { loadAccount: async () => { throw new Error("404"); } },
      });
      expect(res).toMatchObject({ accounts: [], highestUsedIndex: -1 });
    });

    it("validates options", async () => {
      const w = await HdWallet.fromMnemonic(MNEMONIC);
      await expect(w.discoverAccounts(undefined as any)).rejects.toThrow(/options/);
      await expect(
        w.discoverAccounts({ gapLimit: 0, horizon: { loadAccount: async () => ({}) } }),
      ).rejects.toThrow(/gapLimit/);
      await expect(w.discoverAccounts({ horizon: {} as any })).rejects.toThrow(/loadAccount/);
      expect(DEFAULT_GAP_LIMIT).toBe(20);
    });
  });
});
