# Contributing to Lumen

We welcome contributions! Please follow these guidelines:

1. Pick an open issue from [ISSUES.md](../ISSUES.md).
2. Create a branch named `feature/issue-<number>`.
3. Ensure `pnpm lint`, `pnpm build`, and `pnpm test` pass.
4. Open a pull request referencing the issue.

## Contract README requirement

Every crate under `contracts/*` must include a `README.md` documenting its public interface and who may call what. New contracts are not considered complete until their README is added in the same pull request.

Use the following template (copy it into `contracts/<crate>/README.md` and fill in each section):

```markdown
# <Contract Name>

## Purpose

One or two sentences describing what this contract does and why it exists.

## Entrypoints

| Function | Auth | Description |
| --- | --- | --- |
| `init(...)` | `admin` | Initializes contract state. |
| `...` | `public` / `admin` / `operator` / `none` | What the function does. |

## Storage

| Key | Type | Description |
| --- | --- | --- |
| `DataKey::...` | `...` | What is stored and when it changes. |

## Events

| Event | Topics | Data | When emitted |
| --- | --- | --- | --- |
| `...` | `...` | `...` | ... |

## Errors

| Error | Code | Meaning |
| --- | --- | --- |
| `Error::...` | `...` | ... |

## Security notes

- Who may call each privileged entrypoint and how auth is enforced (`require_auth`, admin checks, etc.).
- Any invariants, reentrancy considerations, or trust assumptions.
- Upgrade/admin key handling and initialization guards.
```

Keep the README in sync with the contract: if you add, rename, or remove an entrypoint, storage key, event, or error, update the corresponding table in the same change.