# Policy Guard Contract

The `policy-guard` contract enforces configurable spending and transfer policies for a vault or account. It tracks per-asset limits, allow/deny lists, and cooldown windows, and exposes a single `check` entrypoint that other contracts (or off-chain callers) can use to validate an intended action before it is executed.

## Purpose

- Centralise policy rules (per-asset caps, allowlists/denylists, cooldowns) in one contract.
- Provide a stateless-friendly `check` view that returns whether an action is permitted and why not.
- Allow an admin to update policy configuration and rotate the admin role.

## Entrypoints

| Function | Auth / Role | Description |
| --- | --- | --- |
| `initialize(env, admin, config)` | None (one-time) | Sets the initial admin and policy configuration. Fails if already initialised. |
| `set_admin(env, new_admin)` | Current admin | Transfers the admin role to `new_admin`. |
| `get_admin(env)` | None | Returns the current admin address. |
| `set_config(env, config)` | Admin | Replaces the full policy configuration. |
| `get_config(env)` | None | Returns the current policy configuration. |
| `set_asset_limit(env, asset, limit)` | Admin | Sets or updates the per-asset spending limit. |
| `get_asset_limit(env, asset)` | None | Returns the configured limit for `asset` (0 if unset). |
| `set_allowed(env, account, allowed)` | Admin | Adds or removes `account` from the allowlist. |
| `set_blocked(env, account, blocked)` | Admin | Adds or removes `account` from the denylist. |
| `is_allowed(env, account)` | None | Returns whether `account` is permitted by the allow/deny lists. |
| `check(env, from, to, asset, amount)` | None (view) | Validates a transfer against all active policies. Returns `Ok(())` or a policy error. |
| `record_spend(env, asset, amount)` | Admin | Records spend against the per-asset limit for the current window. |
| `reset_window(env, asset)` | Admin | Resets the spend counter for `asset` (used when a cooldown window elapses). |

## Storage Keys

All persistent state is stored under typed `DataKey` variants:

| Key | Type | Description |
| --- | --- | --- |
| `DataKey::Admin` | `Address` | Current admin address. |
| `DataKey::Config` | `PolicyConfig` | Global policy configuration (window length, default limits, flags). |
| `DataKey::AssetLimit(Asset)` | `i128` | Per-asset spending limit. |
| `DataKey::AssetSpent(Asset)` | `i128` | Amount spent in the current window for `asset`. |
| `DataKey::Allowed(Address)` | `bool` | Allowlist membership flag. |
| `DataKey::Blocked(Address)` | `bool` | Denylist membership flag. |
| `DataKey::LastReset(Asset)` | `u64` | Ledger timestamp of the last window reset for `asset`. |

## Events

| Event | Topics | Data | Emitted when |
| --- | --- | --- | --- |
| `init` | `("policy", "init")` | `(admin, config)` | Contract is initialised. |
| `admin_changed` | `("policy", "admin")` | `(old_admin, new_admin)` | Admin role is transferred. |
| `config_updated` | `("policy", "config")` | `config` | Policy configuration is replaced. |
| `limit_set` | `("policy", "limit")` | `(asset, limit)` | Per-asset limit is updated. |
| `list_updated` | `("policy", "list")` | `(account, kind, value)` | Allow/deny list membership changes. |
| `spend_recorded` | `("policy", "spend")` | `(asset, amount, total)` | Spend is recorded against a limit. |
| `window_reset` | `("policy", "reset")` | `(asset, timestamp)` | A spend window is reset. |

## Errors

| Error | Meaning |
| --- | --- |
| `AlreadyInitialized` | `initialize` was called on an already-initialised contract. |
| `NotInitialized` | An entrypoint requiring state was called before `initialize`. |
| `Unauthorized` | Caller is not the current admin. |
| `InvalidConfig` | Provided configuration is malformed (e.g. zero window, negative limit). |
| `AccountBlocked` | `from` or `to` is on the denylist. |
| `AccountNotAllowed` | `from` or `to` is not on the allowlist when the allowlist is enforced. |
| `LimitExceeded` | `amount` would exceed the per-asset limit for the current window. |
| `InvalidAmount` | `amount` is zero or negative. |
| `WindowNotElapsed` | `reset_window` called before the cooldown window elapsed. |

## Security Notes

- **Admin-only mutations.** Every state-changing entrypoint other than `initialize` requires `admin.require_auth()` and checks the caller against `DataKey::Admin`. `initialize` must be called atomically at deploy time to avoid front-running.
- **View-only `check`.** `check` performs no state mutation and requires no auth; it is safe to call from other contracts. Callers must still enforce the result themselves — `check` does not block a transfer on its own.
- **Denylist precedence.** If an account is both allowed and blocked, the denylist wins. `is_allowed` returns `false` in that case.
- **Window accounting.** `record_spend` and `reset_window` are admin-controlled; integrators must call `reset_window` after the configured window elapses, otherwise limits remain consumed. `LastReset` is used to enforce `WindowNotElapsed`.
- **No reentrancy surface.** The contract makes no external calls, so reentrancy is not a concern; however, integrators that call `check` then transfer must ensure no state changes between the two steps.
- **Overflow safety.** All arithmetic on limits and spend uses checked operations and returns `LimitExceeded` / `InvalidAmount` rather than panicking.