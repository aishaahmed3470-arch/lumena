import { Account, Asset, Keypair, Networks, type Transaction } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { ensurePaymentTrustline } from "../stellar/account-helpers.js";
import { parseIssuedAssetIdentifier } from "../stellar/asset-utils.js";
import type { StellarClient } from "../stellar/client.js";
import { compareAccountSponsorship, inspectAccountSponsorship } from "../stellar/sponsorship.js";

const owner = Keypair.random();
const issuer = Keypair.random();
const asset = new Asset("Usd1", issuer.publicKey());
const line = { asset_code: asset.code, asset_issuer: asset.issuer, is_authorized: false };

function setup() {
  const loadAccount = vi.fn();
  const submitTransaction = vi.fn<(tx: Transaction) => Promise<{ successful: boolean; hash: string }>>();
  const client = {
    horizon: { loadAccount, submitTransaction },
    networkPassphrase: Networks.TESTNET,
  } as unknown as StellarClient;
  return { client, loadAccount, submitTransaction };
}

describe("issued asset identifiers", () => {
  it("preserves case and accepts codes up to twelve characters", () => {
    for (const code of ["Z", "Usd1", "a12345678901"]) {
      expect(parseIssuedAssetIdentifier(`${code}:${issuer.publicKey()}`).getCode()).toBe(code);
    }
  });

  it("rejects whitespace, malformed codes, and invalid issuers", () => {
    const address = issuer.publicKey();
    const wrongChecksum = (address[54] === "A" ? "B" : "A") + address.slice(55);
    for (const value of [
      "native", `:${address}`, `U_SD:${address}`, `a123456789012:${address}`,
      ` Usd:${address}`, `Usd:${address}\n`, `Usd:${address.toLowerCase()}`,
      `Usd:${address.slice(0, 54)}${wrongChecksum}`, `Usd:${address}:extra`,
    ]) expect(() => parseIssuedAssetIdentifier(value)).toThrow();
  });
});

describe("payment trustlines", () => {
  it("skips native assets and assets issued by the signer", async () => {
    const { client, loadAccount, submitTransaction } = setup();
    for (const paymentAsset of [Asset.native(), new Asset("OWN", owner.publicKey())]) {
      await expect(ensurePaymentTrustline({ client, sourceKeypair: owner, asset: paymentAsset }))
        .resolves.toEqual({ status: "not-required" });
    }
    expect(loadAccount).not.toHaveBeenCalled();
    expect(submitTransaction).not.toHaveBeenCalled();
  });

  it("leaves a matching unauthorized trustline intact", async () => {
    const { client, loadAccount, submitTransaction } = setup();
    loadAccount.mockResolvedValue({ balances: [line] });
    await expect(ensurePaymentTrustline({ client, sourceKeypair: owner, asset }))
      .resolves.toEqual({ status: "existing", authorized: false });
    expect(submitTransaction).not.toHaveBeenCalled();
  });

  it("submits one signed changeTrust for the exact issuer and checks authorization", async () => {
    const { client, loadAccount, submitTransaction } = setup();
    loadAccount
      .mockResolvedValueOnce(Object.assign(new Account(owner.publicKey(), "10"), {
        balances: [{ ...line, asset_issuer: owner.publicKey() }],
      }))
      .mockResolvedValueOnce({ balances: [{ ...line, is_authorized: true }] });
    submitTransaction.mockResolvedValue({ successful: true, hash: "trustline-hash" });

    await expect(ensurePaymentTrustline({ client, sourceKeypair: owner, asset, limit: "5.5" }))
      .resolves.toEqual({ status: "created", authorized: true, hash: "trustline-hash" });
    expect(submitTransaction).toHaveBeenCalledTimes(1);
    const [[tx]] = submitTransaction.mock.calls;
    expect(tx.source).toBe(owner.publicKey());
    expect(tx.operations).toEqual([expect.objectContaining({ type: "changeTrust", line: asset, limit: "5.5000000" })]);
    expect(owner.verify(tx.hash(), tx.signatures[0].signature)).toBe(true);
  });

  it.each(["0", "-1", "1e2", "1.00000001", "922337203685.4775808"])(
    "rejects invalid limit %s before a network call",
    async (limit) => {
      const { client, loadAccount } = setup();
      await expect(ensurePaymentTrustline({ client, sourceKeypair: owner, asset, limit })).rejects.toThrow(/limit/);
      expect(loadAccount).not.toHaveBeenCalled();
    },
  );

  it("reports a failed transaction without treating the line as created", async () => {
    const { client, loadAccount, submitTransaction } = setup();
    loadAccount.mockResolvedValue(Object.assign(new Account(owner.publicKey(), "10"), { balances: [] }));
    submitTransaction.mockResolvedValue({ successful: false, hash: "failed-hash" });
    await expect(ensurePaymentTrustline({
      client, sourceKeypair: owner, asset, limit: "922337203685.4775807",
    })).rejects.toThrow(/transaction failed/);
    expect(loadAccount).toHaveBeenCalledTimes(1);
  });
});

describe("account sponsorship", () => {
  it("distinguishes sponsor transitions and reports net reserve changes", async () => {
    const { client, loadAccount } = setup();
    loadAccount
      .mockResolvedValueOnce({ num_sponsoring: 0, num_sponsored: 0 })
      .mockResolvedValueOnce({ sponsor: issuer.publicKey(), num_sponsoring: 1, num_sponsored: 2 });
    const before = await inspectAccountSponsorship(client, owner.publicKey());
    const after = await inspectAccountSponsorship(client, owner.publicKey());
    expect(loadAccount).toHaveBeenCalledWith(owner.publicKey());
    expect(compareAccountSponsorship(before, after)).toEqual({
      sponsorChange: "started", sponsoringDelta: 1, sponsoredDelta: 2,
    });
    expect(compareAccountSponsorship(after, before).sponsorChange).toBe("ended");
    expect(compareAccountSponsorship(after, { ...after, sponsor: owner.publicKey() }).sponsorChange).toBe("transferred");
    expect(compareAccountSponsorship(after, after).sponsorChange).toBe("unchanged");
    expect(() => compareAccountSponsorship(after, { ...after, networkPassphrase: Networks.PUBLIC })).toThrow(/networks/);
  });

  it("rejects malformed sponsorship state and propagates Horizon failures", async () => {
    const { client, loadAccount } = setup();
    loadAccount.mockResolvedValueOnce({ num_sponsoring: -1, num_sponsored: 0 });
    await expect(inspectAccountSponsorship(client, owner.publicKey())).rejects.toThrow(/sponsorship state/);
    loadAccount.mockRejectedValueOnce(new Error("Horizon unavailable"));
    await expect(inspectAccountSponsorship(client, owner.publicKey())).rejects.toThrow("Horizon unavailable");
  });
});
