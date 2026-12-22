# Token SEP-41

SEP-41 compliant fungible token contract for the Soroban smart contract platform. Implements the Stellar Asset Contract–style token interface (transfer, approve/allowance, mint, burn, balance queries) with configurable admin-controlled minting and burning.

## Entrypoints

| Function | Auth required | Role | Description |
| --- | --- | --- | --- |
| `initialize(admin, name, symbol, decimals)` | `admin` | Admin | One-time setup; sets admin, metadata, and total supply to 0. |
| `name() -> String` | None | Public | Returns the token name. |
| `symbol() -> String` | None | Public | Returns the token symbol. |
| `decimals() -> u32` | None | Public | Returns the number of decimals. |
| `total_supply() -> i128` | None | Public | Returns the total minted supply. |
| `balance(id: Address) -> i128` | None | Public | Returns the balance of `id`. |
| `allowance(from: Address, spender: Address) -> i128` | None | Public | Returns the remaining allowance of `spender` for `from`. |
| `transfer(from: Address, to: Address, amount: i128)` | `from` | Token holder | Moves `amount` from `from` to `to`. |
| `transfer_from(spender: Address, from: Address, to: Address, amount: i128)` | `spender` | Approved spender | Moves `amount` from `from` to `to`, consuming allowance. |
| `approve(from: Address, spender: Address, amount: i128, expiration_ledger: u32)` | `from` | Token holder | Sets allowance for `spender`, valid until `expiration_ledger`. |
| `mint(to: Address, amount: i128)` | `admin` | Admin | Mints `amount` to `to` and increases total supply. |
| `burn(from: Address, amount: i128)` | `from` | Token holder | Burns `amount` from `from` and decreases total supply. |
| `burn_from(spender: Address, from: Address, amount: i128)` | `spender` | Approved spender | Burns `amount` from `from`, consuming allowance. |
| `set_admin(new_admin: Address)` | `admin` | Admin | Transfers admin role to `new_admin`. |
| `admin() -> Address` | None | Public | Returns the current admin address. |

## Storage keys

| Key | Type | Description |
| --- | --- | --- |
| `DataKey::Admin` | `Address` | Current admin address. |
| `DataKey::Name` | `String` | Token name. |
| `DataKey::Symbol` | `String` | Token symbol. |
| `DataKey::Decimals` | `u32` | Token decimals. |
| `DataKey::TotalSupply` | `i128` | Total supply of the token. |
| `DataKey::Balance(Address)` | `i128` | Balance for a given address. |
| `DataKey::Allowance(Address, Address)` | `AllowanceData` | Allowance amount and expiration ledger for `(from, spender)`. |

## Events

| Event | Topics | Data | Emitted by |
| --- | --- | --- | --- |
| `Transfer` | `(from, to)` | `amount: i128` | `transfer`, `transfer_from`, `mint`, `burn`, `burn_from` |
| `Approve` | `(from, spender)` | `(amount: i128, expiration_ledger: u32)` | `approve` |
| `Mint` | `(to,)` | `amount: i128` | `mint` |
| `Burn` | `(from,)` | `amount: i128` | `burn`, `burn_from` |
| `SetAdmin` | `(old_admin, new_admin)` | — | `set_admin` |

## Errors

| Error | Code | Meaning |
| --- | --- | --- |
| `AlreadyInitialized` | 1 | `initialize` called more than once. |
| `NotInitialized` | 2 | Contract has not been initialized. |
| `InsufficientBalance` | 3 | Sender balance is lower than the requested amount. |
| `InsufficientAllowance` | 4 | Spender allowance is lower than the requested amount. |
| `AllowanceExpired` | 5 | Allowance has expired at the current ledger. |
| `InvalidAmount` | 6 | Amount is negative or otherwise invalid. |
| `Unauthorized` | 7 | Caller is not authorized for the requested action. |
| `Overflow` | 8 | Arithmetic overflow in balance or supply calculation. |

## Security notes

- **Authorization:** Every state-mutating entrypoint calls `require_auth` on the appropriate address (`from`, `spender`, or `admin`). Never trust caller-supplied addresses without auth.
- **Initialization:** `initialize` must be called exactly once; subsequent calls fail with `AlreadyInitialized`. Deploy and initialize atomically to avoid front-running.
- **Allowance expiry:** Allowances are bound to an `expiration_ledger`. `transfer_from` and `burn_from` reject expired allowances with `AllowanceExpired`; integrators should refresh allowances before expiry.
- **Arithmetic:** All balance and supply arithmetic uses checked operations and returns `Overflow` on failure. Amounts must be non-negative (`InvalidAmount`).
- **Admin powers:** The admin can mint arbitrary supply and reassign the admin role. Admin keys should be held in a multisig or governed contract; consider renouncing or rotating admin via `set_admin`.
- **Self-transfers:** `transfer` from an address to itself is permitted and leaves balances unchanged, but still emits a `Transfer` event.
- **Zero amounts:** Transfers and approvals of zero are permitted and emit events; integrators should not rely on events to infer non-zero movement.