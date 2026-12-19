# TTL Manager

## Purpose

The TTL Manager contract centralises the management of Soroban storage entry time-to-live (TTL) values for the protocol. Soroban requires that persistent and temporary storage entries be periodically extended before they expire; this contract provides a single, governed place to record and apply TTL extension policy so that other contracts and operators do not each have to hard-code their own thresholds.

It is responsible for:

- Storing the configured TTL extension parameters (threshold and extend-to values) used when bumping entries.
- Exposing a permissioned entrypoint that extends the TTL of a caller-supplied set of storage keys.
- Emitting events whenever TTL parameters are changed or entries are extended, so off-chain indexers and monitoring can track storage health.

## Entrypoints

| Function | Auth / Role | Description |
| --- | --- | --- |
| `initialize(env, admin, ...)` | None on first call (one-time initialiser) | Sets the initial admin and default TTL parameters. Fails if the contract has already been initialised. |
| `set_admin(env, new_admin)` | Current admin | Transfers the admin role to `new_admin`. |
| `get_admin(env)` | None (read-only) | Returns the currently configured admin address. |
| `set_ttl_config(env, threshold, extend_to)` | Admin | Updates the stored TTL threshold and extend-to values. Validates that `threshold <= extend_to`. |
| `get_ttl_config(env)` | None (read-only) | Returns the current `(threshold, extend_to)` TTL configuration. |
| `extend_ttl(env, keys)` | Admin | Extends the TTL of each supplied storage key using the configured parameters and emits an event per extension. |
| `bump(env, key)` | Admin | Extends the TTL of a single storage key. |

> Note: exact parameter names and signatures are defined in `src/lib.rs`; this table reflects the public interface exposed by the contract.

## Storage Keys

| Key | Type | Description |
| --- | --- | --- |
| `Admin` | `Address` | The address authorised to mutate configuration and extend TTLs. |
| `TtlConfig` | `TtlConfig { threshold: u32, extend_to: u32 }` | The TTL threshold and extend-to values applied by `extend_ttl` / `bump`. |

Storage is instance/persistent as defined in `src/lib.rs`; keys are declared as an enum in the contract's storage module.

## Events

| Event | Topics | Data | Emitted when |
| --- | --- | --- | --- |
| `AdminChanged` | `("admin",)` | `(old_admin, new_admin)` | The admin role is transferred via `set_admin`. |
| `TtlConfigChanged` | `("ttl_config",)` | `(threshold, extend_to)` | TTL configuration is updated via `set_ttl_config`. |
| `TtlExtended` | `("ttl_extended", key)` | `extend_to` | A storage key's TTL is extended via `extend_ttl` / `bump`. |

## Errors

| Error | Meaning |
| --- | --- |
| `AlreadyInitialized` | `initialize` was called on a contract that already has an admin set. |
| `NotInitialized` | An operation requiring configuration was called before `initialize`. |
| `Unauthorized` | The caller is not the configured admin. |
| `InvalidTtlConfig` | `threshold` is greater than `extend_to`, or values are otherwise invalid. |

Error variants are defined in the contract's `Error` enum in `src/lib.rs`.

## Security Notes

- **Admin-gated mutations.** All state-changing entrypoints (`set_admin`, `set_ttl_config`, `extend_ttl`, `bump`) require `admin.require_auth()`. Read-only getters are unauthenticated.
- **One-time initialisation.** `initialize` must be called exactly once; a second call returns `AlreadyInitialized` to prevent admin takeover. Deploy and initialise atomically to avoid front-running the initialiser.
- **Configuration validation.** `set_ttl_config` rejects configurations where `threshold > extend_to`, preventing nonsensical TTL bumps that would fail or shorten entry lifetimes.
- **Admin transfer is immediate.** `set_admin` takes effect immediately with no two-step acceptance flow; ensure the new admin address is correct before calling, as a mistaken transfer cannot be reversed without the new admin's cooperation.
- **Event observability.** All privileged changes emit events; monitor `AdminChanged` and `TtlConfigChanged` for unexpected modifications.
- **No fund custody.** This contract does not hold or transfer tokens; its blast radius is limited to TTL configuration and the storage entries it is asked to extend.