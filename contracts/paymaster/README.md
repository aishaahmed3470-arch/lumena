# Paymaster Contract

The paymaster contract sponsors transaction fees on behalf of users. It holds a funded balance and, when a user submits a sponsored transaction, the paymaster pays the network fee on their behalf — subject to per-user and global spending policies enforced on-chain.

## Entrypoints

| Function | Auth / Role | Description |
| --- | --- | --- |
| `initialize(env, admin, token, policy)` | None (one-time; fails if already initialized) | Sets the admin, the fee token address, and the initial spending policy. |
| `set_admin(env, new_admin)` | Current admin | Transfers admin rights. |
| `set_policy(env, policy)` | Admin | Replaces the spending policy (per-tx cap, per-user cap, global cap, allowlist flag). |
| `deposit(env, from, amount)` | `from` (requires auth) | Transfers `amount` of the fee token from `from` into the paymaster balance. |
| `withdraw(env, to, amount)` | Admin | Sends `amount` of the fee token from the paymaster balance to `to`. |
| `sponsor(env, user, amount)` | Admin or authorized sponsor | Records a sponsorship for `user` of up to `amount`, enforcing policy limits and available balance. |
| `get_balance(env)` | None (view) | Returns the paymaster's current fee-token balance. |
| `get_policy(env)` | None (view) | Returns the active spending policy. |
| `get_user_spent(env, user)` | None (view) | Returns the amount sponsored for `user` in the current window. |
| `get_admin(env)` | None (view) | Returns the current admin address. |

## Storage Keys

| Key | Type | Description |
| --- | --- | --- |
| `DataKey::Admin` | `Address` | Contract administrator. |
| `DataKey::Token` | `Address` | Fee token contract used for deposits, withdrawals and sponsorship accounting. |
| `DataKey::Policy` | `Policy` | Active spending policy (caps and allowlist settings). |
| `DataKey::Balance` | `i128` | Tracked paymaster balance available for sponsorship. |
| `DataKey::UserSpent(Address)` | `i128` | Amount sponsored for a given user within the current accounting window. |
| `DataKey::TotalSpent` | `i128` | Total amount sponsored across all users within the current accounting window. |
| `DataKey::WindowStart` | `u64` | Ledger timestamp at which the current spending window began. |

## Events

| Event | Topics | Data | Emitted when |
| --- | --- | --- | --- |
| `initialized` | `("paymaster", "init")` | `(admin, token)` | Contract is initialized. |
| `admin_changed` | `("paymaster", "admin")` | `(old_admin, new_admin)` | Admin is transferred. |
| `policy_updated` | `("paymaster", "policy")` | `Policy` | Spending policy is replaced. |
| `deposited` | `("paymaster", "deposit")` | `(from, amount)` | Funds are deposited. |
| `withdrawn` | `("paymaster", "withdraw")` | `(to, amount)` | Funds are withdrawn by the admin. |
| `sponsored` | `("paymaster", "sponsor")` | `(user, amount)` | A sponsorship is recorded for a user. |

## Errors

| Error | Meaning |
| --- | --- |
| `AlreadyInitialized` | `initialize` was called on an already-initialized contract. |
| `NotInitialized` | A function requiring initialization was called before `initialize`. |
| `Unauthorized` | Caller is not the admin (or otherwise lacks the required role). |
| `InvalidAmount` | Amount is zero or negative. |
| `InsufficientBalance` | Paymaster balance is too low to cover the requested sponsorship or withdrawal. |
| `PolicyViolation` | Requested sponsorship exceeds the per-transaction, per-user, or global cap, or the user is not allowlisted. |
| `InvalidPolicy` | Policy parameters are inconsistent (e.g. a cap is negative or a cap exceeds a higher-level cap). |
| `TokenError` | The underlying fee token transfer failed. |

## Security Notes

- **Admin is the only privileged role.** `set_admin`, `set_policy`, and `withdraw` require admin auth. `sponsor` requires admin (or an explicitly authorized sponsor) auth; it must never be callable by an arbitrary user.
- **Initialization is one-shot.** `initialize` must reject a second call with `AlreadyInitialized` to prevent admin takeover.
- **All state-changing entrypoints require auth.** `deposit` authenticates `from`; admin-only functions authenticate the stored admin. View functions are read-only and require no auth.
- **Policy enforcement is on-chain.** Per-transaction, per-user, and global caps are checked inside `sponsor` before any state is written; a failed check must leave storage unchanged.
- **Balance accounting must match token transfers.** `deposit` and `withdraw` update `Balance` only after the token transfer succeeds, and `sponsor` must not allow spending beyond the tracked balance.
- **Window resets are time-based.** `UserSpent` and `TotalSpent` are reset when the ledger timestamp passes the window boundary; the reset must be applied before cap checks to avoid stale-limit bypasses.
- **No reentrancy assumptions.** Token calls are external; state is updated before/after transfers in a way that keeps `Balance` consistent even if the token contract re-enters.
- **Withdrawals are admin-only and bounded by balance.** The admin cannot withdraw more than the tracked balance, and withdrawals cannot dip into funds already committed to in-flight sponsorships.