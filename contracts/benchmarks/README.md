# Benchmarks

Benchmark harness for the Soroban contracts in this repository. It measures the gas and
resource cost of the hot paths exposed by the contract crates so that regressions can be
caught before they reach a release.

> **Note:** This crate is a development/testing tool. It is **not** deployed on-chain and
> exposes no contract entrypoints of its own.

## Purpose

- Provide repeatable, comparable measurements of contract entrypoints (invocations,
  storage reads/writes, and CPU/memory budget consumption).
- Give contributors a single command to run before opening a performance-sensitive PR.
- Serve as the source of truth for the cost numbers quoted in the other contract READMEs.

## Layout

| Path | Description |
| --- | --- |
| `src/lib.rs` | Benchmark definitions and the reusable harness helpers. |
| `src/main.rs` | Binary entrypoint that runs the benchmark suite and prints a report. |

## How to run

From the repository root:

```bash
# Run the full benchmark suite
cargo run --release -p benchmarks

# Run a single benchmark (name passed through to the harness)
cargo run --release -p benchmarks -- <benchmark-name>

# Run the crate's own tests
cargo test -p benchmarks
```

Always use `--release`: debug builds produce numbers that are not comparable to the
baselines recorded in CI.

## Entrypoints

This crate is a plain Rust library + binary; it does not implement a `#[contractimpl]`
block and therefore has **no on-chain entrypoints**.

The callable surface used by the harness is:

| Item | Kind | Description |
| --- | --- | --- |
| `main` (`src/main.rs`) | binary entrypoint | Parses CLI arguments, runs the selected benchmarks, and prints results. |
| Harness helpers (`src/lib.rs`) | library functions | Set up a `Env`, register the contract under test, and invoke the target entrypoint while capturing resource usage. |

Each benchmark exercises one public entrypoint of a contract crate (for example
initialisation, deposit/withdraw style state transitions, and read-only queries). The
contract-side entrypoints themselves are documented in the corresponding
`contracts/<name>/README.md`.

## Storage keys

None. The benchmarks crate defines no persistent storage of its own; it only creates
ephemeral `Env` instances (and, where needed, temporary ledger snapshots) in memory for
the duration of a run. Any storage keys touched during a benchmark belong to the contract
being measured and are documented in that contract's README.

## Events

None. The crate emits no contract events. Events published by the contract under test
during a benchmark are discarded with the temporary `Env`.

## Errors

The harness surfaces failures as ordinary Rust errors / panics rather than contract
`Error` enum variants:

| Condition | Behaviour |
| --- | --- |
| Unknown benchmark name passed on the CLI | Exits with a non-zero status and lists the available benchmark names. |
| Contract invocation returns an error | The benchmark fails and reports the contract error, so a broken contract cannot silently produce a "fast" result. |
| Missing or malformed fixture / setup data | Fails fast during setup, before any measurement is recorded. |

Contract-level error codes are defined and documented in each contract crate's README.

## Security notes

- **Not production code.** Nothing in this crate is compiled into a deployed contract
  wasm; do not import it from a contract crate.
- **No secrets.** Benchmarks use deterministic, publicly known test keys and addresses.
  Never add real keys, funded accounts, or network credentials to fixtures.
- **No network access.** Benchmarks run against an in-memory `Env`; they must not perform
  RPC calls or depend on external services, so results stay reproducible.
- **Determinism.** Keep inputs fixed and avoid wall-clock or randomness-dependent setup;
  otherwise reported numbers cannot be compared across runs.
- **Resource limits.** Benchmarks intentionally push entrypoints near their budget limits
  to measure headroom. Treat any benchmark that trips a budget limit as a signal to
  review the contract, not as a reason to raise the limit in the harness.