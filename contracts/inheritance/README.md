# Inheritance Contract

The inheritance contract manages the designation and execution of inheritance plans for vault owners. It allows an owner to nominate beneficiaries with defined shares and a claim delay, and allows beneficiaries to claim their allocated assets once the owner's vault has been marked as inactive (e.g. after a prolonged inactivity period). It is designed to integrate with the vault contract and the broader family of contracts in this repository.

## Entrypoints

| Function | Auth / Role | Description |
| --- | --- | --- |
| `initialize(env, owner, vault, claim_delay)` | `owner` (must authorize) | One-time setup. Stores the owner, the associated vault address, and the claim delay (in ledgers). Fails if already initialized. |
| `set_beneficiaries(env, owner, beneficiaries)` | `owner` (must authorize) | Replaces the full beneficiary list. Each entry specifies an address and a share (basis points). Shares must sum to `10_000`. |
| `get_beneficiaries(env)` | Public (read-only) | Returns the current list of beneficiaries and their shares. |
| `get_owner(env)` | Public (read-only) | Returns the configured owner address. |
| `get_vault(env)` | Public (read-only) | Returns the configured vault address. |
| `get_claim_delay(env)` | Public (read-only) | Returns the configured claim delay in ledgers. |
| `mark_owner_inactive(env, caller)` | `vault` (must authorize) | Called by the vault contract when the owner has been inactive for the required period. Starts the claim window. |
| `claim(env, beneficiary)` | `beneficiary` (must authorize) | Allows a listed beneficiary to claim their share once the owner is marked inactive and the claim delay has elapsed. Marks the beneficiary as claimed to prevent double-claims. |
| `has_claimed(env, beneficiary)` | Public (read-only) | Returns whether a given beneficiary has already claimed. |
| `is_owner_inactive(env)` | Public (read-only) | Returns whether the owner has been marked inactive. |
| `cancel(env, owner)` | `owner` (must authorize) | Cancels the inheritance plan (e.g. if the owner becomes active again). Clears the inactive flag and prevents further claims. |

> Note: exact function signatures and parameter types are defined in `src/lib.rs`; this table summarizes the public interface and the authorization model.

## Storage Keys

Storage is organized under typed keys (see `DataKey` in `src/lib.rs`):

| Key | Type | Description |
| --- | --- | --- |
| `Owner` | `Address` | The vault owner who controls the inheritance plan. |
| `Vault` | `Address` | The vault contract authorized to mark the owner inactive. |
| `ClaimDelay` | `u32` | Number of ledgers that must elapse after inactivity before claims are allowed. |
| `Beneficiaries` | `Vec<Beneficiary>` | List of `(address, share_bps)` entries. |
| `OwnerInactive` | `bool` | Set to `true` by the vault when the owner is deemed inactive. |
| `Claimed` | `Map<Address, bool>` | Tracks which beneficiaries have already claimed. |
| `Initialized` | `bool` | Guards against re-initialization. |

## Events

Events are emitted via `env.events().publish(...)` with topics defined in `src/lib.rs`:

| Event | Topics | Data | When |
| --- | --- | --- | --- |
| `Initialized` | `("inheritance", "init")` | `(owner, vault, claim_delay)` | On successful `initialize`. |
| `BeneficiariesSet` | `("inheritance", "beneficiaries")` | `Vec<Beneficiary>` | When `set_beneficiaries` succeeds. |
| `OwnerInactive` | `("inheritance", "inactive")` | `owner` | When the vault marks the owner inactive. |
| `Claimed` | `("inheritance", "claim")` | `(beneficiary, amount)` | When a beneficiary successfully claims. |
| `Cancelled` | `("inheritance", "cancel")` | `owner` | When the owner cancels the plan. |

## Errors

Errors are defined in the `Error` enum in `src/lib.rs` and returned as `Result<_, Error>`:

| Error | Meaning |
| --- | --- |
| `AlreadyInitialized` | `initialize` called more than once. |
| `NotInitialized` | A function requiring setup was called before `initialize`. |
| `Unauthorized` | Caller is not the required role (owner, vault, or beneficiary). |
| `InvalidShares` | Beneficiary shares do not sum to `10_000` (100%). |
| `InvalidBeneficiary` | Beneficiary entry is malformed (e.g. zero share or duplicate address). |
| `OwnerNotInactive` | `claim` called before the owner has been marked inactive. |
| `ClaimDelayNotElapsed` | `claim` called before the claim delay has passed. |
| `AlreadyClaimed` | Beneficiary has already claimed. |
| `NotBeneficiary` | Caller is not in the beneficiary list. |
| `PlanCancelled` | Claim attempted after the owner cancelled the plan. |

## Security Notes

- **Authorization:** Every state-mutating entrypoint calls `require_auth()` on the appropriate address. `mark_owner_inactive` is restricted to the configured `Vault` address; `set_beneficiaries` and `cancel` are restricted to `Owner`; `claim` is restricted to the calling `beneficiary`.
- **Initialization guard:** `initialize` can only be called once; subsequent calls return `AlreadyInitialized`. This prevents an attacker from overwriting the owner or vault.
- **Share validation:** Beneficiary shares are validated to sum to exactly `10_000` basis points, preventing over-allocation or under-allocation of the estate.
- **Double-claim prevention:** The `Claimed` map ensures each beneficiary can claim at most once, even if `claim` is invoked repeatedly.
- **Inactivity gating:** Claims are only possible after the trusted `Vault` contract marks the owner inactive and the configured `ClaimDelay` has elapsed, mitigating premature claims.
- **Cancellation:** The owner can cancel the plan at any time, which clears the inactive flag and blocks further claims. This protects an owner who becomes active again.
- **Trust boundary:** The contract trusts the configured `Vault` address to correctly determine owner inactivity. Deployments must ensure the vault address is set to the legitimate vault contract.
- **No reentrancy concerns:** The contract does not make external calls to untrusted contracts during state transitions; all authorization is enforced via Soroban's `require_auth`.