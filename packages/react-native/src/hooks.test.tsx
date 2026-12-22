import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@lumen/core", () => ({
  KeyManager: vi.fn(function (this: { storage: unknown }, storage: unknown) {
    this.storage = storage;
  }),
  installCryptoProvider: vi.fn(),
}));

import type { LumenClient } from "@lumen/web-sdk";
import { KeyManager } from "@lumen/core";
import { LumenNativeProvider, useLumenNative } from "./context.js";
import type { ExpoSecureStoreKeyStorage } from "./secure-store.js";
import { useCreateWallet } from "./use-create-wallet.js";
import { useWallet } from "./use-wallet.js";

const keypair = { publicKey: () => "GPUB" };
let client: Record<string, ReturnType<typeof vi.fn>>;
let storage: { flush: ReturnType<typeof vi.fn> };

function wrapper({ children }: { children: ReactNode }) {
  return (
    <LumenNativeProvider
      client={client as unknown as LumenClient}
      storage={storage as unknown as ExpoSecureStoreKeyStorage}
    >
      {children}
    </LumenNativeProvider>
  );
}

beforeEach(() => {
  vi.mocked(KeyManager).mockClear();
  storage = { flush: vi.fn().mockResolvedValue(undefined) };
  client = {
    getWallet: vi.fn(),
    createWalletWithKeypair: vi.fn().mockResolvedValue({ address: "GADDR", id: "w1", keypair }),
  };
});

describe("LumenNativeProvider", () => {
  it("provides client, storage and a key manager backed by storage", () => {
    const { result } = renderHook(() => useLumenNative(), { wrapper });
    expect(result.current.client).toBe(client);
    expect(result.current.storage).toBe(storage);
    expect(KeyManager).toHaveBeenCalledWith(storage);
  });

  it("throws outside the provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderHook(() => useLumenNative())).toThrow(/LumenNativeProvider is required/);
  });
});

describe("useWallet", () => {
  it("loads and refetches the wallet", () => {
    const first = { id: "w1" };
    const second = { id: "w1", updated: true };
    client.getWallet.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const { result } = renderHook(() => useWallet("w1"), { wrapper });
    expect(result.current.wallet).toBe(first);
    act(() => result.current.refetch());
    expect(result.current.wallet).toBe(second);
    expect(client.getWallet).toHaveBeenCalledWith("w1");
  });

  it("captures lookup errors", () => {
    client.getWallet.mockImplementation(() => {
      throw "not found";
    });
    const { result } = renderHook(() => useWallet("missing"), { wrapper });
    expect(result.current.wallet).toBeUndefined();
    expect(result.current.error?.message).toBe("not found");
  });
});

describe("useCreateWallet", () => {
  function setup(overrides: Partial<{ createFromMnemonic: unknown; store: unknown }> = {}) {
    const keyManager = {
      createFromMnemonic: vi.fn(() => ({ mnemonic: "word ".repeat(12).trim(), keypair })),
      store: vi.fn().mockResolvedValue(undefined),
      ...overrides,
    };
    vi.mocked(KeyManager).mockImplementation(function () {
      return keyManager;
    } as never);
    return { keyManager, ...renderHook(() => useCreateWallet(), { wrapper }) };
  }

  it("creates, persists and registers a wallet", async () => {
    const { result, keyManager } = setup();
    let created: unknown;
    await act(async () => {
      created = await result.current.createWallet("pass");
    });
    expect(created).toEqual({ address: "GADDR", id: "w1", publicKey: "GPUB", mnemonic: expect.any(String) });
    expect(keyManager.store).toHaveBeenCalledWith(keypair, "pass", { kdf: "pbkdf2" });
    expect(storage.flush).toHaveBeenCalled();
    expect(client.createWalletWithKeypair).toHaveBeenCalledWith(keypair);
    expect(result.current.data).toEqual(created);
    expect(result.current.recovery).toBeUndefined();
    expect(result.current.loading).toBe(false);
  });

  it("rejects an empty passphrase without generating keys", async () => {
    const { result, keyManager } = setup();
    await act(async () => {
      await expect(result.current.createWallet("")).rejects.toThrow(/non-empty/);
    });
    expect(keyManager.createFromMnemonic).not.toHaveBeenCalled();
    expect(result.current.recovery).toBeUndefined();
  });

  it("exposes recovery material when persistence fails", async () => {
    const { result } = setup({ store: vi.fn().mockRejectedValue(new Error("secure store full")) });
    await act(async () => {
      await expect(result.current.createWallet("pass")).rejects.toThrow("secure store full");
    });
    expect(result.current.error?.message).toBe("secure store full");
    expect(result.current.recovery).toEqual({ publicKey: "GPUB", mnemonic: expect.any(String) });
    expect(client.createWalletWithKeypair).not.toHaveBeenCalled();
  });

  it("normalizes non-Error failures and resets", async () => {
    client.createWalletWithKeypair.mockRejectedValue("server down");
    const { result } = setup();
    await act(async () => {
      await expect(result.current.createWallet("pass")).rejects.toThrow("server down");
    });
    act(() => result.current.reset());
    expect(result.current.error).toBeNull();
    expect(result.current.recovery).toBeUndefined();
    expect(result.current.data).toBeUndefined();
  });
});
