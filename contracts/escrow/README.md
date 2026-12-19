# Escrow Contract

The escrow contract holds funds on behalf of a buyer and a seller until agreed conditions are met. It supports creating an escrow, depositing funds, releasing funds to the seller, refunding the buyer, and cancelling an escrow before funds are released.

## Entrypoints

| Function | Auth / Role required | Description |
| --- | --- | --- |
| `initialize(env, admin)` | Admin (first caller / deployer) | Sets the contract admin used for privileged operations. |
| `create_escrow(env, buyer, seller, amount, token)` | `buyer` | Creates a new escrow record between `buyer` and `seller` for `amount` of `token`. Returns the escrow id. |
| `deposit(env, escrow_id)` | `buyer` | Transfers the escrowed `amount` from the buyer into the contract. |
| `release(env, escrow_id)` | `buyer` (or admin) | Releases the escrowed funds to the seller and marks the escrow as completed. |
| `refund(env, escrow_id)` | `seller` (or admin) | Returns the escrowed funds to the buyer and marks the escrow as refunded. |
| `cancel(env, escrow_id)` | `buyer` | Cancels an escrow that has not yet been funded/released. |
| `get_escrow(env, escrow_id)` | None (read-only) | Returns the stored escrow record for `escrow_id`. |
| `get_admin(env)` | None (read-only) | Returns the current admin address. |

> Auth is enforced with `require_auth()` on the relevant address. Admin-only paths check the stored admin address.

## Storage keys

| Key | Type | Description |
| --- | --- | --- |
| `DataKey::Admin` | `Address` | Contract admin address. |
| `DataKey::Escrow(id)` | `Escrow` | Escrow record: buyer, seller, amount, token, status. |
| `DataKey::EscrowCount` | `u64` | Monotonic counter used to allocate escrow ids. |

## Events

| Event | Topics | Data | Emitted when |
| --- | --- | --- | --- |
| `escrow_created` | `("escrow", "created", escrow_id)` | `(buyer, seller, amount, token)` | A new escrow is created. |
| `escrow_deposited` | `("escrow", "deposited", escrow_id)` | `(buyer, amount)` | Funds are deposited into the escrow. |
| `escrow_released` | `("escrow", "released", escrow_id)` | `(seller, amount)` | Funds are released to the seller. |
| `escrow_refunded` | `("escrow", "refunded", escrow_id)` | `(buyer, amount)` | Funds are refunded to the buyer. |
| `escrow_cancelled` | `("escrow", "cancelled", escrow_id)` | `()` | An escrow is cancelled. |

## Error codes

| Code | Name | Meaning |
| --- | --- | --- |
| `1` | `NotInitialized` | Contract admin has not been set. |
| `2` | `AlreadyInitialized` | `initialize` was called more than once. |
| `3` | `EscrowNotFound` | No escrow exists for the given id. |
| `4` | `InvalidState` | Operation is not valid for the escrow's current status. |
| `5` | `Unauthorized` | Caller is not permitted to perform the operation. |
| `6` | `InvalidAmount` | Amount is zero or otherwise invalid. |
| `7` | `InsufficientFunds` | Buyer does not have enough balance to fund the escrow. |

## Security notes

- **Authorization:** Every state-changing entrypoint calls `require_auth()` on the acting party (`buyer`, `seller`, or `admin`). Never trust a caller-supplied address without verifying auth.
- **State transitions:** Escrows move through `Created -> Funded -> Released | Refunded`, or `Created -> Cancelled`. Operations that do not match the current status return `InvalidState`.
- **Reentrancy / double-spend:** Status is updated before external token transfers so funds cannot be released or refunded twice.
- **Admin powers:** The admin can release or refund in dispute scenarios. Admin is set once at initialization and cannot be changed without an explicit admin-only path.
- **Token handling:** The contract uses the token address stored at escrow creation; callers cannot substitute a different token at release/refund time.
- **Read-only calls:** `get_escrow` and `get_admin` do not require auth and expose only public escrow data.