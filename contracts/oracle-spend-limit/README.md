# Oracle Spend Limit Contract

The `oracle-spend-limit` contract enforces per-oracle spending limits for oracle-submitted operations. It tracks cumulative spend per oracle over a configurable window and rejects operations that would exceed the configured cap, providing a safety layer against compromised or misbehaving oracle keys.

## Entrypoints

| Function | Auth / Role | Description |
| --- | --- | --- |
| `initialize(env, admin, default_limit, window)` | Admin (first caller / initializer) | Sets the contract admin, default per-oracle spend limit, and the accounting window length. Can only be called once. |
| `set_admin(env, new_admin)` | Current admin | Transfers admin rights to `new_admin`. |
| `set_default_limit(env, limit)` | Admin | Updates the default spend limit applied to oracles without a custom limit. |
| `set_oracle_limit(env, oracle, limit)` | Admin | Sets a custom spend limit for a specific oracle. |
| `remove_oracle_limit(env, oracle)` | Admin | Removes a custom limit so the oracle falls back to the default limit. |
| `get_oracle_limit(env, oracle)` | Public (read-only) | Returns the effective limit for `oracle` (custom limit if set, otherwise the default). |
| `get_spent(env, oracle)` | Public (read-only) | Returns the amount `oracle` has spent within the current window. |
| `get_remaining(env, oracle)` | Public (read-only) | Returns the remaining spend allowance for `oracle` in the current window. |
| `record_spend(env, oracle, amount)` | Authorized caller (oracle / registered spender) | Records `amount` of spend for `oracle`. Reverts if the spend would exceed the oracle's effective limit within the current window. |
| `reset_window(env, oracle)` | Admin or permissionless after window expiry | Resets the accounting window for `oracle` once the configured window has elapsed. |

> Exact function signatures and authorization checks are defined in `src/lib.rs`; the table above reflects the public interface exposed by the contract.

## Storage Keys

| Key | Type | Description |
| --- | --- | --- |
| `Admin` | `Address` | Contract administrator authorized to configure limits. |
| `DefaultLimit` | `i128` | Default per-oracle spend limit. |
| `Window` | `u64` | Length of the accounting window (ledger sequence or timestamp units). |
| `OracleLimit(Address)` | `i128` | Optional custom spend limit for a specific oracle. |
| `Spent(Address)` | `i128` | Cumulative spend recorded for an oracle in the current window. |
| `WindowStart(Address)` | `u64` | Start marker of the current accounting window for an oracle. |

## Events

| Event | Topics | Data | Emitted When |
| --- | --- | --- | --- |
| `init` | `("init",)` | `(admin, default_limit, window)` | Contract is initialized. |
| `admin_set` | `("admin_set",)` | `new_admin` | Admin rights are transferred. |
| `limit_set` | `("limit_set", oracle)` | `limit` | A custom oracle limit is set. |
| `limit_removed` | `("limit_removed", oracle)` | — | A custom oracle limit is removed. |
| `default_limit_set` | `("default_limit_set",)` | `limit` | The default limit is updated. |
| `spend_recorded` | `("spend_recorded", oracle)` | `(amount, total_spent)` | Spend is successfully recorded for an oracle. |
| `window_reset` | `("window_reset", oracle)` | `new_window_start` | An oracle's accounting window is reset. |

## Errors

| Error | Meaning |
| --- | --- |
| `AlreadyInitialized` | `initialize` was called more than once. |
| `NotInitialized` | Contract has not been initialized. |
| `Unauthorized` | Caller is not permitted to perform the action (e.g. non-admin configuration). |
| `InvalidLimit` | Provided limit is negative or otherwise invalid. |
| `InvalidWindow` | Provided window length is zero or invalid. |
| `LimitExceeded` | Recording the spend would exceed the oracle's effective limit in the current window. |
| `InvalidAmount` | Spend amount is negative or zero where a positive amount is required. |
| `WindowNotExpired` | Attempted window reset before the current window elapsed. |

## Security Notes

- **Admin-only configuration:** All limit and window configuration entrypoints require admin authorization. Admin transfer should be performed carefully; a compromised admin can raise limits arbitrarily.
- **Spend accounting integrity:** `record_spend` must only be callable by trusted, authorized callers (the oracle itself or a registered spender contract). Unauthorized callers must be rejected to prevent limit exhaustion or bypass.
- **Window enforcement:** Spend is tracked per oracle per window. Resets are only permitted after the window has elapsed to prevent premature allowance replenishment.
- **Overflow safety:** Cumulative spend and limit arithmetic must use checked operations to avoid overflow/underflow.
- **Default vs. custom limits:** Oracles without a custom limit inherit the default limit; lowering the default affects all such oracles immediately.
- **Read-only queries:** `get_*` entrypoints are permissionless and expose no sensitive state beyond limits and spend totals.
- **Initialization:** `initialize` is single-use; ensure it is invoked atomically at deployment to prevent front-running of admin assignment.