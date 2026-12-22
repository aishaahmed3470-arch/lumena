# Proxy Contract

The proxy contract is a thin, upgradeable forwarding layer that sits in front of one or more target contracts. It exposes a stable address to callers while delegating execution to a configured implementation, and it records the implementation pointer and administrative metadata in contract storage.

## Purpose

- Provide a single, stable contract address for integrations.
- Forward calls to a configured target/implementation contract.
- Restrict reconfiguration (implementation changes, admin transfer) to an authorized admin.
- Emit events whenever the proxy configuration changes so off-chain indexers can track it.

## Entrypoints

| Function | Auth / Role | Description |
| --- | --- | --- |
| `initialize(env, admin, implementation)` | None on first call; fails if already initialized | Sets the initial admin and implementation addresses. Can only be called once. |
| `upgrade(env, new_implementation)` | Admin only (`admin.require_auth()`) | Points the proxy at a new implementation contract. Emits an upgrade event. |
| `set_admin(env, new_admin)` | Admin only | Transfers administrative control to `new_admin`. Emits an admin-change event. |
| `admin(env)` | None (read-only) | Returns the current admin address. |
| `implementation(env)` | None (read-only) | Returns the current implementation address. |
| `forward(env, function, args)` | Caller authenticated as required by the target | Invokes `function` with `args` on the current implementation and returns its result. |

> Note: exact function names and signatures are defined in `src/lib.rs`; this table mirrors the public `#[contractimpl]` surface. Keep it in sync when the interface changes.

## Storage Keys

| Key | Type | Description |
| --- | --- | --- |
| `Admin` | `Address` | Address permitted to call admin-only entrypoints. |
| `Implementation` | `Address` | Address of the contract currently receiving forwarded calls. |
| `Initialized` | `bool` | Guards against re-initialization. |

Storage is accessed through typed `DataKey` variants; do not write raw keys directly.

## Events

| Event | Topics | Data | Emitted by |
| --- | --- | --- | --- |
| `initialized` | `("proxy", "init")` | `(admin, implementation)` | `initialize` |
| `upgraded` | `("proxy", "upgrade")` | `(old_implementation, new_implementation)` | `upgrade` |
| `admin_changed` | `("proxy", "admin")` | `(old_admin, new_admin)` | `set_admin` |

## Errors

| Error | Meaning |
| --- | --- |
| `AlreadyInitialized` | `initialize` was called on an already-initialized proxy. |
| `NotInitialized` | An entrypoint requiring configuration was called before `initialize`. |
| `Unauthorized` | Caller is not the current admin for an admin-only entrypoint. |
| `InvalidImplementation` | The supplied implementation address is invalid (e.g. zero/self). |
| `ForwardFailed` | The forwarded call to the implementation failed. |

## Security Notes

- **Admin is the root of trust.** The admin can repoint the proxy to arbitrary code via `upgrade`. Protect the admin key (e.g. multisig or governance contract) and rotate it with `set_admin` when needed.
- **Initialize atomically.** Call `initialize` in the same transaction as deployment to prevent front-running the initial admin/implementation setup.
- **Re-initialization is blocked.** `Initialized` is set on first `initialize`; subsequent calls return `AlreadyInitialized`.
- **Auth is enforced on the proxy, not assumed from the caller.** Admin-only entrypoints call `require_auth()` on the stored admin address.
- **Forwarded calls preserve caller context.** The proxy must not silently escalate privileges; the target contract remains responsible for its own authorization checks.
- **Validate implementation addresses.** Reject self-references and invalid addresses in `upgrade` to avoid accidental lock-out.
- **Events are the audit trail.** All configuration changes emit events; indexers and monitors should alert on unexpected `upgraded` or `admin_changed` events.