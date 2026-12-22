import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@lumen/core", () => ({ installCryptoProvider: vi.fn() }));

import { installCryptoProvider } from "@lumen/core";
import { installNativeCrypto } from "./crypto.js";

describe("installNativeCrypto", () => {
  const install = vi.fn();

  beforeEach(() => {
    install.mockClear();
    vi.mocked(installCryptoProvider).mockClear();
    vi.stubGlobal("require", vi.fn(() => ({ install })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("installs quick-crypto and registers the WebCrypto provider", () => {
    installNativeCrypto();
    expect(install).toHaveBeenCalled();
    expect(globalThis.Buffer).toBeDefined();
    const provider = vi.mocked(installCryptoProvider).mock.calls[0][0];
    expect(provider.subtle).toBe(globalThis.crypto.subtle);
    const bytes = provider.getRandomValues(new Uint8Array(8));
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes).toHaveLength(8);
  });

  it("throws when WebCrypto was not installed", () => {
    vi.stubGlobal("crypto", undefined);
    expect(() => installNativeCrypto()).toThrow(/did not install WebCrypto/);
    expect(installCryptoProvider).not.toHaveBeenCalled();
  });

  it("throws when subtle is missing", () => {
    vi.stubGlobal("crypto", { getRandomValues: () => undefined });
    expect(() => installNativeCrypto()).toThrow(/did not install WebCrypto/);
  });
});
