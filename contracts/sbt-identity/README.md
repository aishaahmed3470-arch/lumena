# SBT Identity Contract

Soulbound token (SBT) identity registry for the protocol. Each account may be issued a non-transferable identity token that proves membership/verification status. Tokens are bound to the holder and cannot be transferred or sold.

## Purpose

- Issue non-transferable identity tokens to verified accounts.
- Track verification status and metadata (e.g. tier, expiry) per holder.
- Allow authorized issuers to mint, revoke, and update identity records.
- Provide read-only queries for other contracts and off-chain consumers.

## Entrypoints

| Function | Auth / Role | Description |
| --- | --- | --- |
| `initialize(admin)` | None (one-time) | Sets the contract admin. Fails if already initialized. |
| `set_issuer(issuer, allowed)` | Admin | Grants or revokes issuer privileges. |
| `mint(issuer, holder, metadata)` | Issuer | Issues a new SBT to `holder`. Fails if holder already has one. |
| `revoke(issuer, holder)` | Issuer | Revokes the SBT held by `holder`. |
| `update_metadata(issuer, holder, metadata)` | Issuer | Updates metadata for an existing SBT. |
| `transfer(...)` | — | Disabled. Always fails; SBTs are non-transferable. |
| `get_identity(holder)` | None (view) | Returns the identity record for `holder`, if any. |
| `has_identity(holder)` | None (view) | Returns whether `holder` holds a valid SBT. |
| `is_issuer(account)` | None (view) | Returns whether `account` is an authorized issuer. |
| `get_admin()` | None (view) | Returns the current admin address. |

## Storage Keys

| Key | Type | Description |
| --- | --- | --- |
| `Admin` | `Address` | Contract administrator. |
| `Issuers` | `Map<Address, bool>` | Authorized issuer accounts. |
| `Identities` | `Map<Address, IdentityRecord>` | Identity record per holder (metadata, issued-at, status). |
| `TotalSupply` | `u64` | Number of active SBTs. |

## Events

| Event | Fields | Emitted when |
| --- | --- | --- |
| `Initialized` | `admin` | Contract is initialized. |
| `IssuerSet` | `issuer`, `allowed` | Issuer privileges are granted/revoked. |
| `IdentityMinted` | `issuer`, `holder`, `metadata` | A new SBT is issued. |
| `IdentityRevoked` | `issuer`, `holder` | An SBT is revoked. |
| `MetadataUpdated` | `issuer`, `holder`, `metadata` | Identity metadata is updated. |

## Errors

| Error | Meaning |
| --- | --- |
| `AlreadyInitialized` | `initialize` called more than once. |
| `NotInitialized` | Contract has not been initialized. |
| `Unauthorized` | Caller is not admin/issuer for the operation. |
| `AlreadyHasIdentity` | Holder already owns an SBT. |
| `IdentityNotFound` | No identity record exists for the holder. |
| `TransferNotAllowed` | Attempted transfer of a soulbound token. |
| `InvalidMetadata` | Metadata failed validation. |

## Security Notes

- **Non-transferable:** `transfer` is permanently disabled; SBTs cannot be moved between accounts.
- **Role separation:** Only the admin can manage issuers; only issuers can mint/revoke/update. Admin is set once and cannot be changed without an explicit admin-only path.
- **One identity per holder:** `mint` rejects holders that already have an active SBT to prevent duplicates.
- **Revocation:** Revoked identities are removed from active supply and no longer satisfy `has_identity`.
- **Initialization guard:** All mutating entrypoints require initialization; `initialize` is callable exactly once.
- **Input validation:** Metadata is validated before storage; invalid payloads revert with `InvalidMetadata`.