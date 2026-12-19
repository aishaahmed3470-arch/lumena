# Smart Account Contract

## Purpose

The smart account contract implements a programmable account abstraction wallet. It allows a user (the account owner) to authorize a set of signers and execute arbitrary contract calls through the account, with configurable authentication and session-based access. It is intended to serve as the on-chain identity and execution proxy for a user, enabling features such as multi-signer authorization, session keys, and delegated execution.

## Entrypoints

| Function | Auth / Role | Description |
| --- | --- | --- |
| `__constructor` | Deployer | Initializes the account with the owner and initial configuration. |
| `owner` | Public (view) | Returns the current owner of the account. |
| `set_owner` | Owner | Transfers ownership of the account to a new address. |
| `add_signer` | Owner | Adds a signer to the account's authorized signer set. |
| `remove_signer` | Owner | Removes a signer from the authorized signer set. |
| `is_signer` | Public (view) | Returns whether an address is an authorized signer. |
| `signers` | Public (view) | Returns the list of authorized signers. |
| `execute` | Owner or authorized signer | Executes a call (or batch of calls) from the account to a target contract. |
| `create_session` | Owner | Creates a session key with scoped permissions and an expiry. |
| `revoke_session` | Owner | Revokes an existing session key. |
| `session` | Public (view) | Returns the details of a session key. |
| `validate_session` | Public (view) | Validates whether a session key is active and permitted for a given call. |

> Note: Exact function names and signatures are defined in `src/lib.rs`; this table summarizes the public interface and the authorization model enforced by each entrypoint.

## Storage Keys

| Key | Type | Description |
| --- | --- | --- |
| `Owner` | `Address` | The current owner of the account. |
| `Signers` | `Vec<Address>` | The set of authorized signers. |
| `Sessions` | `Map<Address, Session>` | Active session keys mapped to their configuration (permissions, expiry). |
| `Nonce` | `u64` | Replay-protection nonce for executed calls. |

## Events

| Event | Description |
| --- | --- |
| `OwnerChanged` | Emitted when ownership is transferred. |
| `SignerAdded` | Emitted when a signer is added. |
| `SignerRemoved` | Emitted when a signer is removed. |
| `Executed` | Emitted when a call is executed from the account. |
| `SessionCreated` | Emitted when a session key is created. |
| `SessionRevoked` | Emitted when a session key is revoked. |

## Errors

| Error | Description |
| --- | --- |
| `Unauthorized` | Caller is not the owner or an authorized signer. |
| `NotOwner` | Caller is not the account owner. |
| `NotSigner` | Caller is not an authorized signer. |
| `SignerAlreadyExists` | Attempted to add a signer that is already present. |
| `SignerNotFound` | Attempted to remove a signer that does not exist. |
| `SessionNotFound` | Referenced session key does not exist. |
| `SessionExpired` | Session key has passed its expiry. |
| `SessionNotPermitted` | Session key is not permitted to perform the requested call. |
| `InvalidNonce` | Provided nonce does not match the expected value. |

## Security Notes

- **Authorization:** All state-mutating entrypoints require `require_auth` on the owner or an authorized signer. Session-based execution validates the session's scope and expiry before allowing a call.
- **Replay protection:** Executed calls consume a monotonically increasing nonce to prevent replay attacks.
- **Session scoping:** Session keys should be created with the minimum required permissions and a short expiry; they can be revoked at any time by the owner.
- **Ownership transfer:** `set_owner` should be treated as a sensitive operation; ensure the new owner address is correct before invoking.
- **Signer management:** Only the owner may add or remove signers. Removing the last signer may leave the account unable to execute calls unless the owner retains authority.
- **Arbitrary execution:** `execute` can invoke any target contract with arbitrary data; callers must ensure targets and payloads are trusted.