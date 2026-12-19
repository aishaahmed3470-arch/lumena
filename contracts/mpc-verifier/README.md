# MPC Verifier Contract

The `mpc-verifier` contract verifies threshold MPC signatures (Ed25519 and secp256k1) produced by an off-chain MPC committee, and records the verified signing key set on-chain so other contracts can trust it.

## Purpose

- Register and rotate the MPC committee's public key set (group key + per-participant shares/commitments).
- Verify signatures submitted by callers against the currently active key set.
- Expose the active key set and verification results to other contracts (e.g. bridge / relayer logic) via read-only entrypoints.
- Enforce an epoch/version scheme so signatures are only accepted for the key set that was active when they were produced.

## Entrypoints

| Function | Auth / Role | Description |
| --- | --- | --- |
| `initialize(env, admin, initial_keys)` | Admin (first call only) | Sets the contract admin and installs the initial MPC key set. Fails if already initialized. |
| `set_admin(env, new_admin)` | Current admin | Transfers admin rights. |
| `register_key_set(env, epoch, keys, proof)` | Admin | Registers a new MPC key set for `epoch`. `epoch` must be strictly greater than the current epoch. |
| `revoke_key_set(env, epoch)` | Admin | Marks a key set epoch as revoked; signatures referencing it are rejected. |
| `verify_signature(env, epoch, message, signature) -> bool` | Public (read-only) | Verifies `signature` over `message` against the key set registered for `epoch`. Returns `false` for unknown/revoked epochs. |
| `verify_and_record(env, epoch, message, signature)` | Public | Verifies the signature and, on success, records the verification (used to prevent replay). Fails with an error if verification fails. |
| `is_verified(env, epoch, message_hash) -> bool` | Public (read-only) | Returns whether a given message hash has already been verified for `epoch`. |
| `get_key_set(env, epoch) -> Option<KeySet>` | Public (read-only) | Returns the key set registered for `epoch`. |
| `current_epoch(env) -> u32` | Public (read-only) | Returns the highest registered epoch. |
| `get_admin(env) -> Address` | Public (read-only) | Returns the current admin address. |

## Storage Keys

| Key | Type | Description |
| --- | --- | --- |
| `Admin` | `Address` | Contract administrator. |
| `Initialized` | `bool` | Guards against re-initialization. |
| `CurrentEpoch` | `u32` | Highest registered key set epoch. |
| `KeySet(u32)` | `KeySet` | Key set (group key, participant commitments, scheme) for a given epoch. |
| `Revoked(u32)` | `bool` | Whether the key set for an epoch has been revoked. |
| `Verified(u32, BytesN<32>)` | `bool` | Replay-protection marker for a verified message hash under an epoch. |

## Events

| Event | Topics | Data | Emitted when |
| --- | --- | --- | --- |
| `init` | `("init",)` | `admin` | Contract is initialized. |
| `admin_changed` | `("admin",)` | `(old_admin, new_admin)` | Admin is transferred. |
| `key_set_registered` | `("keyset", epoch)` | `KeySet` | A new key set is registered. |
| `key_set_revoked` | `("revoke", epoch)` | `()` | A key set epoch is revoked. |
| `signature_verified` | `("verified", epoch)` | `message_hash` | A signature is verified and recorded. |

## Errors

| Error | Meaning |
| --- | --- |
| `AlreadyInitialized` | `initialize` called more than once. |
| `NotInitialized` | Entrypoint called before `initialize`. |
| `Unauthorized` | Caller is not the admin. |
| `InvalidEpoch` | Epoch is not strictly greater than `CurrentEpoch`, or refers to an unknown epoch. |
| `EpochRevoked` | The referenced key set epoch has been revoked. |
| `InvalidKeySet` | Key set is malformed (wrong participant count, bad commitments, etc.). |
| `InvalidSignature` | Signature failed verification against the key set. |
| `AlreadyVerified` | Message hash was already verified for this epoch (replay). |

## Security Notes

- **Admin-only mutations.** `set_admin`, `register_key_set`, and `revoke_key_set` require `admin.require_auth()`. All other entrypoints are permissionless but read-only or replay-protected.
- **Monotonic epochs.** Key sets can only be added at strictly increasing epochs; an old epoch can never be re-registered, preventing rollback to a compromised key set.
- **Revocation is permanent.** Once an epoch is revoked it cannot be un-revoked; callers must rotate to a new epoch.
- **Replay protection.** `verify_and_record` stores `(epoch, message_hash)` and rejects duplicates. `verify_signature` is stateless and does not record; callers relying on it must handle replay themselves.
- **Verification is bound to the epoch.** Signatures are only valid for the key set of the epoch supplied; callers should pass the epoch that was active when the message was signed.
- **No secret material on-chain.** Only public keys/commitments are stored; the contract never handles private shares.
- **Initialization front-running.** `initialize` must be called atomically by the deployer; the `Initialized` guard prevents re-initialization.