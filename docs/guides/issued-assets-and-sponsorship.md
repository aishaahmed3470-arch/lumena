# Issued assets and account sponsorship

Use the following helpers from `@lumen/core` with a Stellar client configured for the intended network.

## Identify an issued asset

`parseIssuedAssetIdentifier("CODE:ISSUER")` returns a Stellar SDK `Asset`.
Codes are case-sensitive and contain 1–12 ASCII letters or digits. Use the issuer's
uppercase, checksum-valid Stellar account address. The parser rejects whitespace and
native asset aliases. Use `parseAsset` if your interface also accepts a native asset.

## Prepare to receive a payment

```ts
const asset = parseIssuedAssetIdentifier(identifier);
const result = await ensurePaymentTrustline({
  client,
  sourceKeypair: recipientKeypair,
  asset,
  limit: "100.00",
});
```

The recipient signs the trustline transaction. Native assets and assets issued by
the recipient return `not-required`. An exact existing trustline returns `existing`
with its current authorization state and keeps its existing limit. A new line returns
`created` with the transaction hash and its authorization state as reported by Horizon.
If `authorized` is false, wait for issuer authorization before sending payment.
Check the recipient's remaining trustline capacity for the intended payment amount.

The optional limit must be a positive decimal amount with up to seven fractional
digits. Without a limit, Stellar uses the maximum trustline limit. The recipient
needs sufficient XLM for fees and the additional reserve. The helper submits only
the trustline operation. If confirmation fails after submission, inspect the
recipient's current trustline state before retrying.

## Inspect sponsorship changes

```ts
const before = await inspectAccountSponsorship(client, accountId);
// After the sponsorship transaction has reached Horizon:
const after = await inspectAccountSponsorship(client, accountId);
const change = compareAccountSponsorship(before, after);
```

The snapshot includes the account's direct reserve sponsor, if any, and the counts of
entries the account sponsors or has sponsored for it. Comparing snapshots reports
whether the direct sponsor started, ended, transferred, or stayed unchanged, along
with signed changes in both counters. The comparison requires the same account and
network. The counters describe net changes between observations. Use Horizon
transaction history to identify the individual entries or operations involved.
