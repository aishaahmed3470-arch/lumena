# Session Keys Contract

Temporary, scoped signing keys that let a user delegate limited authority to a device or bot without exposing their master key.

## Purpose

The session keys contract issues short-lived, permission-scoped keys that can be used to sign on behalf of a user. Each session key is bound to:

- an **owner** (the account that created it),
- a set of **permissions** (which contract entrypoints it may call),
- an **expiry** (ledger timestamp after which it is invalid),
- an optional **spending/usage limit**.

Owners can revoke a session key at any time. Revocation is immediate and permanent.

## Entrypoints

| Function | Auth required | Role | Description |
| --- | --- | --- | --- |
| `initialize(admin)` | None (once) | Admin setup | Sets the contract admin. Can only be called once. |
| `create_session_key(owner, key, permissions, expires_at, limit)` | `owner` | Owner | Registers a new session key for `owner`. Fails if the key already exists or `expires_at` is in the past. |
| `revoke_session_key(owner, key)` | `owner` | Owner | Permanently revokes a session key. Only the key's owner may call this. |
| `revoke_all(owner)` | `owner` | Owner | Revokes every session key belonging to `owner`. |
| `is_valid(key)` | None | Public view | Returns `true` if the key exists, is not revoked, and has not expired. |
| `get_session_key(key)` | None | Public view | Returns the stored session key record, or `None`. |
| `get_keys_by_owner(owner)` | None | Public view | Lists all session keys registered by `owner`. |
| `record_usage(key, amount)` | `key` (session key) | Session key | Increments usage against the key's limit. Fails if the key is invalid or the limit would be exceeded. |
| `set_admin(new_admin)` | `admin` | Admin | Transfers the contract admin role. |

> Auth is enforced with `require_auth()` on the address named in the `Auth required` column. Public view functions perform no auth check.

## Storage Keys

| Key | Type | Description |
| --- | --- | --- |
| `Admin` | `Address` | Contract administrator. |
| `SessionKey(Address)` | `SessionKey` | Session key record keyed by the session key address. |
| `OwnerKeys(Address)` | `Vec<Address>` | List of session key addresses owned by an account. |
| `Usage(Address)` | `i128` | Accumulated usage for a session key. |

`SessionKey` stores `{ owner, permissions, expires_at, revoked, limit }`.

## Events

| Event | Data | Emitted when |
| --- | --- | --- |
| `session_key_created` | `(owner, key, expires_at)` | A new session key is registered. |
| `session_key_revoked` | `(owner, key)` | A session key is revoked. |
| `all_keys_revoked` | `(owner)` | `revoke_all` is called. |
| `usage_recorded` | `(key, amount)` | Usage is recorded against a key. |
| `admin_changed` | `(old_admin, new_admin)` | Admin role is transferred. |

## Errors

| Error | Meaning |
| --- | --- |
| `AlreadyInitialized` | `initialize` was called more than once. |
| `NotInitialized` | Admin has not been set. |
| `Unauthorized` | Caller is not the required owner/admin. |
| `KeyAlreadyExists` | A session key with this address is already registered. |
| `KeyNotFound` | No session key exists for the given address. |
| `KeyExpired` | The session key's `expires_at` has passed. |
| `KeyRevoked` | The session key has been revoked. |
| `LimitExceeded` | Recording usage would exceed the key's limit. |
| `InvalidExpiry` | `expires_at` is not in the future. |

## Security Notes

- **Owner-only mutation.** `create_session_key`, `revoke_session_key`, and `revoke_all` all call `require_auth()` on `owner`; a session key can never revoke or create other keys.
- **Expiry is checked on every use.** `is_valid` and `record_usage` reject keys whose `expires_at` is at or before the current ledger timestamp. Expired keys are not deleted, so they remain auditable.
- **Revocation is irreversible.** There is no "un-revoke" entrypoint; a revoked key must be re-created as a new key.
- **Limits are enforced before mutation.** `record_usage` checks the limit before writing `Usage`, so a failed call leaves state unchanged.
- **Admin is not a superuser over keys.** The admin can transfer the admin role but cannot create or revoke another account's session keys.
- **No key material is stored.** The contract stores only the session key *address* and its metadata; signing keys never touch contract storage.
- **Permissions are advisory at this layer.** Permission checks against target contracts are the responsibility of the calling contract; this contract only records the permission set.