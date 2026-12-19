# Spend Policy Contract

The `spend-policy` contract enforces per-account spending limits and allow/deny rules on outgoing transfers. It is consulted by the treasury/transfer flow before funds are released, letting an account owner (or an authorized policy manager) constrain how much can be spent, to whom, and over what time window.

## Purpose

- Define spend policies (limits, windows, allowlists/denylists) for an account.
- Evaluate whether a proposed spend is permitted under the active policy.
- Track cumulative spend within a rolling window and reset it as windows elapse.
- Allow policy owners to update or revoke policies.

## Entrypoints

| Function | Auth / Role | Description |
| --- | --- | --- |
| `initialize(env, admin)` | Admin (first caller) | One-time initialization; stores the contract admin. |
| `set_policy(env, owner, policy)` | `owner` (or admin) | Creates or replaces the spend policy for `owner`. Requires `owner` auth. |
| `get_policy(env, owner)` | None (view) | Returns the policy configured for `owner`, if any. |
| `remove_policy(env, owner)` | `owner` (or admin) | Deletes the policy for `owner`. Requires `owner` auth. |
| `check_spend(env, owner, amount, recipient)` | Policy manager / caller contract | Evaluates a proposed spend against `owner`'s policy; returns `Ok(())` or a policy error. |
| `record_spend(env, owner, amount)` | Policy manager / caller contract | Records an approved spend, updating the rolling-window accumulator. |
| `remaining_limit(env, owner)` | None (view) | Returns the remaining spendable amount for `owner` in the current window. |
| `set_admin(env, new_admin)` | Current admin | Transfers the contract admin role. |
| `get_admin(env)` | None (view) | Returns the current admin address. |

> Auth notes: mutating entrypoints call `require_auth()` on the relevant address. `check_spend` / `record_spend` are intended to be invoked by the trusted transfer/treasury contract (or an authorized policy manager); callers must be authorized to act on `owner`'s behalf.

## Storage Keys

| Key | Type | Description |
| --- | --- | --- |
| `DataKey::Admin` | `Address` | Contract administrator. |
| `DataKey::Policy(Address)` | `SpendPolicy` | Policy configuration for an owner (limit, window length, allowlist/denylist, flags). |
| `DataKey::Spent(Address)` | `SpentRecord` | Cumulative spend and window start timestamp for an owner. |
| `DataKey::PolicyManager(Address)` | `bool` | Marks an address as an authorized policy manager/caller. |

`SpendPolicy` fields typically include: `limit` (max spend per window), `window` (window duration in ledgers/seconds), `allowlist` / `denylist` of recipients, and an `enabled` flag.

## Events

| Event | Emitted when | Payload |
| --- | --- | --- |
| `policy_set` | A policy is created or updated | `(owner, policy)` |
| `policy_removed` | A policy is deleted | `(owner)` |
| `spend_recorded` | An approved spend is recorded | `(owner, amount, spent_in_window)` |
| `spend_rejected` | A spend fails policy checks | `(owner, amount, reason)` |
| `admin_changed` | Admin role is transferred | `(old_admin, new_admin)` |

## Errors

| Error | Meaning |
| --- | --- |
| `NotInitialized` | Contract has not been initialized. |
| `AlreadyInitialized` | `initialize` called more than once. |
| `Unauthorized` | Caller is not authorized for the requested action. |
| `PolicyNotFound` | No policy exists for the given owner. |
| `PolicyExists` | A policy already exists where one is not allowed. |
| `LimitExceeded` | Proposed spend exceeds the remaining limit for the window. |
| `RecipientNotAllowed` | Recipient is not permitted by the policy's allow/deny rules. |
| `PolicyDisabled` | The policy is disabled and cannot authorize spends. |
| `InvalidPolicy` | Policy parameters are invalid (e.g., zero window, malformed limits). |
| `InvalidAmount` | Amount is zero or otherwise invalid. |

## Security Notes

- **Authorization:** Every mutating entrypoint requires `require_auth()` on the acting address. Only the owner (or admin) may set/remove a policy; only the admin may transfer the admin role.
- **Trusted callers:** `check_spend` and `record_spend` must only be callable by the trusted transfer contract or registered policy managers. Do not expose them to arbitrary callers, or limits can be bypassed or inflated.
- **Window accounting:** `record_spend` must be called atomically with the transfer it approves to prevent double-spend within a window. Window rollover resets the accumulator based on the stored window start.
- **Admin powers:** The admin can transfer admin rights and (where permitted) modify policies. Keep the admin key in a secure, multisig-controlled account.
- **No funds custody:** This contract stores policy state only; it does not hold or transfer tokens. Ensure the transfer contract enforces the policy result before moving funds.
- **Input validation:** Reject zero/negative amounts and invalid window configurations to avoid degenerate policies that either block all spends or permit unlimited spending.