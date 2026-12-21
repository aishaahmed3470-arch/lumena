# Continuous Integration & Automation

Lumen uses GitHub Actions to automate testing, linting, and build verification for all packages across the monorepo.

## Workflows

### CI (`.github/workflows/ci.yml`)

The CI workflow triggers on:
- Pushes to the `main` branch
- Pull requests targeting `main`

### Pipeline Stages

1. **Checkout Repository**: Clones repository code with submodules if any.
2. **Node.js matrix**: Runs the pipeline on Node.js 20 and 22 with fail-fast disabled.
3. **Install pnpm 9**: Installs the configured pnpm package manager.
4. **Cache Dependencies**: Uses GitHub cache action to cache pnpm store directory based on lockfile hash.
5. **Install Dependencies**: Executes `pnpm install --frozen-lockfile` to ensure exact dependency resolution.
6. **Linter**: Executes `pnpm lint` via ESLint across all workspace packages.
7. **Environment reference check**: Ensures `docs/env-reference.md` lists every key in the server Zod environment schema.
8. **Unused-code check**: Runs Knip using `knip.json`; `knip-baseline.json` records the initial baseline policy, with no suppressions.
9. **Build Packages**: Compiles TypeScript across all workspace packages (`pnpm build`).
10. **Unit Tests**: Runs Vitest test suites with coverage for the core, server, web SDK, and React packages.
11. **Duration summary**: Reports elapsed CI time for each Node.js version.

### Documentation (`.github/workflows/docs.yml`)

Changes under `docs/**` build the Astro site, check local Markdown links, and upload the generated site as the `docs-site` artifact.

### Knip baseline

The initial baseline file is committed at `knip-baseline.json`. It intentionally contains no ignored findings: Knip reports unused code as CI failures instead of preserving existing unused files or dependencies.

### Contracts (`.github/workflows/contracts.yml`)

The Contracts workflow validates Soroban smart contracts. It triggers on:
- Pushes to the `main` branch that modify contract code
- Pull requests targeting `main` that modify contract code

Trigger paths are scoped to contract-related files so that unrelated changes do not run the contract pipeline:
- `contracts/**`
- `Cargo.toml` and `Cargo.lock`
- `.github/workflows/contracts.yml`

#### Pipeline Stages

1. **Checkout Repository**: Clones repository code.
2. **Setup Rust Toolchain**: Installs the stable Rust toolchain and adds the `wasm32-unknown-unknown` compilation target.
3. **Cache Cargo**: Caches the Cargo registry and build artifacts to speed up subsequent runs.
4. **Build Contracts**: Compiles the Soroban contracts for the WebAssembly target in release mode:
   ```
   cargo build --target wasm32-unknown-unknown --release
   ```
5. **Strip & Optimize WASM**: Runs `wasm-opt` on the compiled `.wasm` artifacts to strip debug information and optimize the binary, reducing its size.
6. **Enforce Size Budget**: Verifies that each optimized WASM binary is smaller than the **64KB** size budget. The workflow **fails** if any contract exceeds this limit, preventing oversized contracts from being merged.
7. **Export TypeScript ABI**: Generates TypeScript interface definitions from the contract ABI so that client packages can consume typed contract bindings.

#### Acceptance Criteria

- The workflow triggers on contract code changes.
- The workflow fails if any WASM binary exceeds the 64KB size budget.

Contributors modifying contracts should run the equivalent build, `wasm-opt`, and size checks locally before pushing to avoid CI failures.