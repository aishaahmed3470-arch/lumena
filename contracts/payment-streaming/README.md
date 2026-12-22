# Payment Streaming Contract

The `payment-streaming` contract manages recurring, time-based payment streams between a sender and a recipient. A sender funds a stream upfront; the recipient can withdraw the vested portion as time progresses. Streams can be cancelled by the sender (or by the recipient, depending on configuration), with unvested funds returned to the sender.

## Entrypoints

| Function | Auth / Role | Description |
| --- | --- | --- |
| `initialize(env, admin)` | Admin (first caller) | Sets the contract admin. Can only be called once. |
| `create_stream(env, sender, recipient, token, amount, start_time, duration, cancelable)` | `sender` | Creates a new payment stream. Transfers `amount` of `token` from `sender` into the contract. Returns the stream ID. |
| `withdraw(env, stream_id, recipient)` | `recipient` | Withdraws the currently vested (unclaimed) amount to the recipient. |
| `cancel_stream(env, stream_id, caller)` | `sender` or `admin` | Cancels a cancelable stream. Vested funds remain claimable by the recipient; unvested funds are returned to the sender. |
| `get_stream(env, stream_id)` | None (view) | Returns the stream record for `stream_id`. |
| `get_claimable(env, stream_id)` | None (view) | Returns the amount currently claimable by the recipient. |
| `get_streams_by_sender(env, sender)` | None (view) | Lists stream IDs created by `sender`. |
| `get_streams_by_recipient(env, recipient)` | None (view) | Lists stream IDs payable to `recipient`. |
| `set_admin(env, new_admin)` | `admin` | Transfers the admin role to `new_admin`. |

## Storage Keys

| Key | Type | Description |
| --- | --- | --- |
| `DataKey::Admin` | `Address` | Contract admin address. |
| `DataKey::StreamCount` | `u64` | Monotonic counter used to allocate stream IDs. |
| `DataKey::Stream(stream_id)` | `Stream` | Stream record: `sender`, `recipient`, `token`, `total_amount`, `claimed_amount`, `start_time`, `duration`, `cancelable`, `cancelled`. |
| `DataKey::SenderStreams(sender)` | `Vec<u64>` | Stream IDs created by a given sender. |
| `DataKey::RecipientStreams(recipient)` | `Vec<u64>` | Stream IDs payable to a given recipient. |

## Events

| Event | Topics | Data | Emitted When |
| --- | --- | --- | --- |
| `stream_created` | `("stream", "created")` | `(stream_id, sender, recipient, amount)` | A new stream is created. |
| `stream_withdrawn` | `("stream", "withdrawn")` | `(stream_id, recipient, amount)` | A recipient withdraws vested funds. |
| `stream_cancelled` | `("stream", "cancelled")` | `(stream_id, caller, refunded_amount)` | A stream is cancelled. |
| `admin_changed` | `("admin", "changed")` | `(old_admin, new_admin)` | Admin role is transferred. |

## Errors

| Error | Meaning |
| --- | --- |
| `AlreadyInitialized` | `initialize` was called more than once. |
| `NotInitialized` | Contract has not been initialized. |
| `Unauthorized` | Caller is not permitted to perform the action. |
| `StreamNotFound` | No stream exists for the given `stream_id`. |
| `InvalidAmount` | `amount` is zero or negative. |
| `InvalidDuration` | `duration` is zero. |
| `InvalidStartTime` | `start_time` is in the past or otherwise invalid. |
| `StreamNotCancelable` | Attempted to cancel a non-cancelable stream. |
| `StreamAlreadyCancelled` | Attempted to cancel or withdraw from an already-cancelled stream. |
| `NothingToWithdraw` | No vested funds are currently claimable. |
| `TransferFailed` | Token transfer failed. |

## Security Notes

- **Authorization:** Every state-mutating entrypoint calls `require_auth()` on the relevant address (`sender`, `recipient`, or `admin`). View functions require no auth.
- **Fund custody:** The contract holds streamed tokens until withdrawn or refunded. Only `withdraw` (to the recipient) and `cancel_stream` (unvested portion to the sender) can move funds out.
- **Vesting math:** Claimable amount is computed as `total_amount * elapsed / duration - claimed_amount`, clamped to `[0, total_amount - claimed_amount]`. Integer division truncates in favor of the contract; no over-claim is possible.
- **Cancellation:** Only cancelable streams may be cancelled, and only by the sender or admin. Cancellation is idempotent-guarded via the `cancelled` flag.
- **Reentrancy:** Token transfers occur after all state updates to prevent reentrancy.
- **Admin powers:** The admin can cancel any cancelable stream and transfer the admin role. Admin cannot withdraw recipient funds or alter stream terms.
- **Overflow:** All arithmetic uses checked operations; overflow panics rather than wrapping.