# Social Recovery Contract

The social recovery contract provides a guardian-based recovery mechanism for account access. An account owner designates a set of guardians who can collectively initiate and approve a recovery request to transfer ownership/access to a new address. Recovery requires a configurable threshold of guardian approvals within a time window, and the owner can cancel an in-flight recovery at any time.

## Entrypoints

| Function | Auth / Role | Description |
| --- | --- | --- |
| `initialize(owner, guardians, threshold, delay)` | Owner (initializer) | Sets the account owner, guardian set, approval threshold, and recovery delay. Can only be called once. |
| `add_guardian(guardian)` | Owner | Adds a guardian to the guardian set. |
| `remove_guardian(guardian)` | Owner | Removes a guardian from the guardian set. |
| `set_threshold(threshold)` | Owner | Updates the number of guardian approvals required for recovery. |
| `set_delay(delay)` | Owner | Updates the recovery delay (timelock) before a recovery can be executed. |
| `start_recovery(new_owner)` | Guardian | Opens a recovery request targeting `new_owner` and records the caller's approval. |
| `approve_recovery(request_id)` | Guardian | Adds the caller's approval to an existing recovery request. |
| `execute_recovery(request_id)` | Anyone | Executes an approved recovery request once the threshold is met and the delay has elapsed. |
| `cancel_recovery(request_id)` | Owner | Cancels an in-flight recovery request. |
| `get_owner()` | Public (view) | Returns the current owner. |
| `get_guardians()` | Public (view) | Returns the current guardian set. |
| `get_threshold()` | Public (view) | Returns the current approval threshold. |
| `get_delay()` | Public (view) | Returns the current recovery delay. |
| `get_recovery(request_id)` | Public (view) | Returns the stored recovery request (target, approvals, status, timestamps). |

## Storage Keys

| Key | Type | Description |
| --- | --- | --- |
| `Owner` | `Address` | Current account owner. |
| `Guardians` | `Vec<Address>` | List of authorized guardians. |
| `Threshold` | `u32` | Number of guardian approvals required to execute a recovery. |
| `Delay` | `u64` | Minimum time (ledger timestamp/sequence) that must elapse before an approved recovery can be executed. |
| `RecoveryCount` | `u64` | Monotonic counter used to allocate recovery request IDs. |
| `Recovery(request_id)` | `RecoveryRequest` | Per-request record: `new_owner`, `approvals`, `approved_at`, `executed`, `cancelled`. |

## Events

| Event | Emitted When | Data |
| --- | --- | --- |
| `initialized` | `initialize` succeeds | `owner`, `guardians`, `threshold`, `delay` |
| `guardian_added` | `add_guardian` succeeds | `guardian` |
| `guardian_removed` | `remove_guardian` succeeds | `guardian` |
| `threshold_updated` | `set_threshold` succeeds | `threshold` |
| `delay_updated` | `set_delay` succeeds | `delay` |
| `recovery_started` | `start_recovery` succeeds | `request_id`, `initiator`, `new_owner` |
| `recovery_approved` | `approve_recovery` succeeds | `request_id`, `guardian` |
| `recovery_executed` | `execute_recovery` succeeds | `request_id`, `new_owner` |
| `recovery_cancelled` | `cancel_recovery` succeeds | `request_id` |

## Errors

| Error | Condition |
| --- | --- |
| `AlreadyInitialized` | `initialize` called more than once. |
| `NotInitialized` | Any state-dependent call made before `initialize`. |
| `Unauthorized` | Caller is not the owner (or not a guardian where required). |
| `NotGuardian` | Caller is not in the guardian set. |
| `GuardianAlreadyExists` | `add_guardian` called with an existing guardian. |
| `GuardianNotFound` | `remove_guardian` called with an unknown guardian. |
| `InvalidThreshold` | Threshold is zero or exceeds the number of guardians. |
| `InvalidDelay` | Delay value is invalid (e.g. negative/out of range). |
| `RecoveryNotFound` | Referenced `request_id` does not exist. |
| `RecoveryAlreadyExecuted` | Request has already been executed. |
| `RecoveryCancelled` | Request has been cancelled. |
| `ThresholdNotMet` | `execute_recovery` called before enough approvals. |
| `DelayNotElapsed` | `execute_recovery` called before the recovery delay has passed. |
| `AlreadyApproved` | Guardian has already approved the given request. |
| `DuplicateGuardian` | Guardian list contains duplicates. |

## Security Notes

- **Owner-only configuration**: Guardian set, threshold, and delay can only be modified by the current owner. Ownership changes only through a completed recovery.
- **Guardian threshold**: Recovery requires at least `Threshold` distinct guardian approvals; duplicate approvals from the same guardian are rejected (`AlreadyApproved`).
- **Timelock**: The `Delay` provides a window during which the legitimate owner can observe and `cancel_recovery` a malicious or mistaken recovery before it executes.
- **Cancellation**: The owner may cancel any pending recovery at any time, invalidating further approvals and execution.
- **Single-use requests**: A recovery request can be executed at most once; executed or cancelled requests cannot be re-approved or re-executed.
- **Initialization guard**: `initialize` is one-shot to prevent re-initialization/ownership takeover.
- **Threshold bounds**: Threshold must be non-zero and no greater than the current guardian count to avoid unrecoverable or trivially-bypassable states.
- **Authorization checks**: Every mutating entrypoint validates the caller's role (`Owner` or `Guardian`) before modifying state; view functions are permissionless.