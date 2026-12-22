# security-utils

Shared security primitives for the Soroban contracts in this workspace. This crate is a **library** (no contract entrypoints of its own); it provides reusable guards, validation helpers and constants that other contracts import to enforce consistent access control and input hygiene.

## Purpose

- Centralise access-control checks (admin / role / owner) so every contract applies the same rules.
- Provide reusable input validation (addresses, amounts, strings, vectors, bounds).
- Provide safe arithmetic and time helpers that fail loudly instead of silently wrapping.
- Keep security-critical constants (limits, key prefixes, TTLs) in one auditable place.

## Public API

The crate exposes plain Rust functions and types — there are no `#[contractimpl]` entrypoints and no on-chain state of its own. "Auth" below describes what the helper requires the *calling contract* to have already established.

| Item | Kind | Auth / role expectation | Description |
| --- | --- | --- | --- |
| `require_admin(env, admin)` | fn | Caller must be the stored admin; performs `Address::require_auth` | Asserts the supplied address is the contract admin and has authorised the invocation. |
| `require_role(env, role_key, caller)` | fn | Caller must hold the given role | Asserts `caller` is present in the role registry stored under `role_key`. |
| `is_admin(env, admin, addr)` | fn | None (read-only) | Non-panicking predicate for admin checks. |
| `has_role(env, role_key, addr)` | fn | None (read-only) | Non-panicking predicate for role membership. |
| `require_initialized(env)` | fn | None | Panics with `AlreadyInitialized`/`NotInitialized` semantics when the guard flag is missing. |
| `set_initialized(env)` | fn | Caller contract only | Writes the one-shot initialisation flag; second call panics. |
| `require_non_zero(amount)` | fn | None | Rejects zero amounts. |
| `require_positive(amount)` | fn | None | Rejects zero and negative amounts. |
| `require_in_range(value, min, max)` | fn | None | Inclusive bounds check. |
| `require_valid_address(env, addr)` | fn | None | Rejects the zero/placeholder address. |
| `require_non_empty(bytes)` | fn | None | Rejects empty byte slices / strings. |
| `require_max_len(bytes, max)` | fn | None | Rejects payloads longer than `max`. |
| `checked_add` / `checked_sub` / `checked_mul` | fn | None | Overflow-safe arithmetic returning `Result` or panicking with `ArithmeticError`. |
| `safe_transfer` | fn | Caller contract only | Wrapper around token transfer that validates amount and recipient before invoking the token. |
| `now(env)` | fn | None | Current ledger timestamp. |
| `require_not_expired(env, deadline)` | fn | None | Panics with `Expired` when `now > deadline`. |
| `SecurityError` | enum | — | Error type returned by fallible helpers (see below). |

> Exact signatures live in `src/lib.rs`; this table is the contract-facing summary. Helpers that panic use the crate's `SecurityError` codes via `panic_with_error!`.

## Storage keys

This crate defines **no storage of its own**. It only provides key *prefixes* and helpers so consuming contracts can namespace their own data consistently:

| Constant | Value / purpose |
| --- | --- |
| `ADMIN_KEY` | Storage key for the contract admin address. |
| `ROLE_PREFIX` | Prefix used to build per-role keys (`ROLE_PREFIX + role`). |
| `INITIALIZED_KEY` | One-shot initialisation flag. |
| `PAUSED_KEY` | Contract pause flag. |

Consumers are responsible for choosing `instance` vs `persistent` storage and for setting TTLs; the crate never writes to storage except through the explicit `set_initialized` helper.

## Events

None. This crate emits no events; consuming contracts are expected to emit their own audit events after a successful guard check.

## Errors

`SecurityError` (returned by fallible helpers and used as panic codes):

| Variant | Meaning |
| --- | --- |
| `Unauthorized` | Caller is not the admin / does not hold the required role. |
| `NotInitialized` | Guard flag missing; contract must be initialised first. |
| `AlreadyInitialized` | Initialisation attempted twice. |
| `InvalidAmount` | Zero, negative, or out-of-range amount. |
| `InvalidAddress` | Zero / placeholder address supplied. |
| `InvalidInput` | Empty or malformed input. |
| `InputTooLong` | Input exceeds the configured maximum length. |
| `ArithmeticError` | Checked arithmetic overflow/underflow. |
| `Expired` | Deadline has passed. |
| `Paused` | Contract is paused and the operation is blocked. |

## Security notes

- **Auth is the caller's job.** These helpers *assert*; they do not grant. A contract must call `require_admin` / `require_role` (or `Address::require_auth` directly) before mutating state. Never rely on a helper being called elsewhere.
- **Check before write.** Validate inputs and authorisation *before* any storage write or external token call to avoid partial state on panic.
- **No silent wrapping.** Always prefer the `checked_*` helpers over raw arithmetic; Soroban's release profile does not guarantee overflow panics in all paths.
- **One-shot init.** Use `require_initialized` / `set_initialized` to prevent re-initialisation attacks that could overwrite the admin.
- **Namespace your keys.** Always build role keys with `ROLE_PREFIX` to avoid collisions with other contract data.
- **Pause is not auth.** `PAUSED_KEY` blocks operations but must never be used as a substitute for an authorisation check.
- **Auditability.** Keep this crate dependency-light and free of contract-specific logic so the security surface stays small and reviewable.
- **Testing.** Any change here affects every consuming contract; run the full workspace test suite (`cargo test --workspace`) before merging.