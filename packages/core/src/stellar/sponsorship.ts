import { StrKey } from "@stellar/stellar-sdk";
import type { StellarClient } from "./client.js";

export interface AccountSponsorship {
  account: string;
  networkPassphrase: string;
  sponsor: string | null;
  sponsoringEntries: number;
  sponsoredEntries: number;
}

/** Read reserve sponsorship at Horizon's current ledger. Invalid data and network failures throw. */
export async function inspectAccountSponsorship(
  client: StellarClient,
  account: string,
): Promise<AccountSponsorship> {
  if (!StrKey.isValidEd25519PublicKey(account)) throw new Error("Invalid account ID");
  const data = await client.horizon.loadAccount(account);
  const { sponsor, num_sponsoring: sponsoringEntries, num_sponsored: sponsoredEntries } = data;
  if (
    typeof sponsoringEntries !== "number" || !Number.isSafeInteger(sponsoringEntries) || sponsoringEntries < 0
    || typeof sponsoredEntries !== "number" || !Number.isSafeInteger(sponsoredEntries) || sponsoredEntries < 0
    || (sponsor != null && !StrKey.isValidEd25519PublicKey(sponsor))
  ) throw new Error("Invalid Horizon sponsorship state");
  return { account, networkPassphrase: client.networkPassphrase, sponsor: sponsor ?? null, sponsoringEntries, sponsoredEntries };
}

/** Compare snapshots of the same account on the same network. Deltas describe net reserve changes. */
export function compareAccountSponsorship(before: AccountSponsorship, after: AccountSponsorship) {
  if (before.account !== after.account) throw new Error("Sponsorship accounts differ");
  if (before.networkPassphrase !== after.networkPassphrase) throw new Error("Sponsorship networks differ");
  const sponsorChange =
    before.sponsor === after.sponsor ? "unchanged"
    : before.sponsor === null ? "started"
    : after.sponsor === null ? "ended"
    : "transferred";
  return {
    sponsorChange,
    sponsoringDelta: after.sponsoringEntries - before.sponsoringEntries,
    sponsoredDelta: after.sponsoredEntries - before.sponsoredEntries,
  } as const;
}
