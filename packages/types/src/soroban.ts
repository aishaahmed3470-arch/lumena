/**
 * Scalar type tag used to disambiguate a {@link ContractArg} value when
 * converting it to a Soroban `ScVal`.
 *
 * @example
 * ```ts
 * const type: ScValType = "u64";
 * ```
 */
export type ScValType =
  | "bool"
  | "u32"
  | "i32"
  | "u64"
  | "i64"
  | "u128"
  | "i128"
  | "u256"
  | "i256"
  | "symbol"
  | "string"
  | "address"
  | "bytes";

/**
 * Valid scalar input types for Soroban contract arguments.
 * Use this instead of `any[]` when passing arguments to contract invocations.
 *
 * @example
 * ```ts
 * const args: ScValInput[] = [42n, "hello", true, { value: 10n, type: "i128" }];
 * ```
 */
export type ScValInput = string | number | bigint | boolean | ContractArg;

/**
 * A single Soroban contract argument with an optional explicit type tag.
 *
 * When `type` is omitted, the SDK infers the `ScVal` type from the runtime
 * type of `value`.
 *
 * @example
 * ```ts
 * const amount: ContractArg = { value: 1_000_000n, type: "i128" };
 * const memo: ContractArg = { value: "invoice-42" };
 * ```
 */
export interface ContractArg {
  /** Raw argument value. */
  value: string | number | bigint | boolean | Uint8Array;
  /** Optional explicit `ScVal` type; inferred from `value` when omitted. */
  type?: ScValType;
}

/**
 * Description of a Soroban contract invocation.
 *
 * @example
 * ```ts
 * const invocation: ContractInvocation = {
 *   contractId: "CABC...XYZ",
 *   method: "transfer",
 *   args: ["GABC...XYZ", "GDEF...UVW", 1_000_000n],
 * };
 * ```
 */
export interface ContractInvocation {
  /** Contract address (C...) to invoke. */
  contractId: string;
  /** Name of the contract function to call. */
  method: string;
  /** Positional arguments passed to the function. */
  args?: ScValInput[];
}

/**
 * Result of simulating a contract invocation without submitting it.
 *
 * @example
 * ```ts
 * const result: ContractSimulationResult = await client.simulate(invocation);
 * if (result.successful) {
 *   console.log(result.returnValue, result.minResourceFee);
 * }
 * ```
 */
export interface ContractSimulationResult {
  /** Whether the simulated invocation succeeded. */
  successful: boolean;
  /** Decoded return value of the invocation, if any. */
  returnValue?: any;
  /** Minimum resource fee (in stroops) required to submit the transaction. */
  minResourceFee?: string;
  /** CPU instructions consumed by the invocation. */
  cpuInstructions?: number;
  /** Memory bytes consumed by the invocation. */
  memoryBytes?: number;
  /** Error message when `successful` is `false`. */
  error?: string;
}

/**
 * Ledger footprint (read/write sets) touched by a simulated invocation.
 */
export interface SimulationFootprint {
  /** Number of ledger entries read by the invocation. */
  readEntries: number;
  /** Number of ledger entries written by the invocation. */
  writeEntries: number;
  /** Total bytes read from ledger entries. */
  readBytes: number;
  /** Total bytes written to ledger entries. */
  writeBytes: number;
}

/**
 * Compact summary of a Soroban simulation, suitable for audit records.
 *
 * @example
 * ```ts
 * const summary: SimulationSummary = {
 *   successful: true,
 *   minResourceFee: "12345",
 *   cpuInstructions: 1_000_000,
 *   memoryBytes: 262_144,
 *   footprint: { readEntries: 2, writeEntries: 1, readBytes: 512, writeBytes: 256 },
 * };
 * ```
 */
export interface SimulationSummary {
  /** Whether the simulated invocation succeeded. */
  successful: boolean;
  /** Error message when `successful` is `false`. */
  error?: string;
  /** Minimum resource fee (in stroops) required to submit the transaction. */
  minResourceFee?: string;
  /** CPU instructions consumed by the invocation. */
  cpuInstructions?: number;
  /** Memory bytes consumed by the invocation. */
  memoryBytes?: number;
  /** Ledger footprint touched by the invocation. */
  footprint?: SimulationFootprint;
}

/**
 * Configurable resource limits enforced when cosigning Soroban invocations.
 * Any limit left undefined is not enforced.
 *
 * @example
 * ```ts
 * const limits: SorobanResourceLimits = {
 *   maxResourceFeeStroops: 1_000_000n,
 *   maxCpuInstructions: 100_000_000,
 *   maxMemoryBytes: 40 * 1024 * 1024,
 * };
 * ```
 */
export interface SorobanResourceLimits {
  /** Maximum acceptable resource fee in stroops. */
  maxResourceFeeStroops?: bigint;
  /** Maximum acceptable CPU instructions. */
  maxCpuInstructions?: number;
  /** Maximum acceptable memory bytes. */
  maxMemoryBytes?: number;
  /** Maximum acceptable ledger entries read. */
  maxReadEntries?: number;
  /** Maximum acceptable ledger entries written. */
  maxWriteEntries?: number;
  /** Maximum acceptable bytes read from ledger entries. */
  maxReadBytes?: number;
  /** Maximum acceptable bytes written to ledger entries. */
  maxWriteBytes?: number;
}

/**
 * Lifecycle states of a multi-token escrow (see `contracts/escrow/`).
 */
export type EscrowState =
  | "created"
  | "funded"
  | "released"
  | "refunded"
  | "disputed"
  | "resolved";

/**
 * Snapshot of an escrow record as stored by the escrow contract.
 */
export interface EscrowInfo {
  /** Unique escrow identifier. */
  id: string;
  /** Address of the account that deposited the funds. */
  depositor: string;
  /** Address of the intended recipient. */
  recipient: string;
  /** Optional arbiter address authorized to resolve disputes. */
  arbiter?: string;
  /** Asset identifier: "native" for XLM or a SEP-41 token contract address. */
  asset: string;
  /** Escrowed amount in the asset's smallest unit (stroops for XLM). */
  amount: bigint;
  /** Current lifecycle state. */
  state: EscrowState;
  /** Ledger sequence at which the escrow was created. */
  createdAtLedger: number;
  /** Ledger sequence after which an unfulfilled escrow may be refunded. */
  expiresAtLedger: number;
  /** Whether the recipient must explicitly approve release. */
  requiresApproval: boolean;
}

/**
 * A rolling spend window used by spend-policy enforcement.
 */
export interface SpendWindow {
  /** Length of the window in ledgers. */
  windowLedgers: number;
  /** Maximum amount spendable within the window (smallest unit). */
  limit: bigint;
  /** Amount already spent within the current window. */
  spent: bigint;
  /** Ledger sequence at which the current window started. */
  windowStartLedger: number;
}

/**
 * A pending (timelocked) change to a spend limit awaiting activation.
 */
export interface PendingLimitChange {
  /** Proposed new spend limit (smallest unit). */
  newLimit: bigint;
  /** Ledger sequence at which the change was queued. */
  queuedAtLedger: number;
  /** Ledger sequence at which the change becomes effective. */
  effectiveAtLedger: number;
}

/**
 * TTL status of a tracked Soroban ledger entry (see `contracts/ttl-manager/`).
 */
export interface TtlStatus {
  /** Ledger key (or human-readable identifier) of the tracked entry. */
  entryKey: string;
  /** Whether the entry is instance storage (vs. persistent storage). */
  isInstance: boolean;
  /** Current live-until ledger sequence of the entry. */
  liveUntilLedger: number;
  /** Current ledger sequence at the time of the query. */
  currentLedger: number;
  /** Remaining ledgers before the entry is archived. */
  remainingLedgers: number;
  /** Whether the entry is below the configured extension threshold. */
  needsExtension: boolean;
}

/**
 * Estimated rent (resource fee) required to extend an entry's TTL.
 */
export interface RentEstimate {
  /** Ledger key (or human-readable identifier) of the tracked entry. */
  entryKey: string;
  /** Number of ledgers the TTL would be extended by. */
  extendByLedgers: number;
  /** Estimated fee in stroops to perform the extension. */
  estimatedFeeStroops: bigint;
  /** Amount to be reimbursed to the payer, if applicable (stroops). */
  reimbursementStroops: bigint;
  /** Address expected to pay for the extension. */
  payer?: string;
}

/**
 * Configuration for a {@link StellarRpcClient}.
 *
 * All fields are optional; sensible defaults are applied by the client
 * implementation. `url` must point at a Stellar RPC (Soroban RPC) endpoint.
 *
 * @example
 * ```ts
 * const config: StellarRpcConfig = {
 *   url: "https://soroban-testnet.stellar.org",
 *   timeoutMs: 10_000,
 *   retries: 2,
 * };
 * ```
 */
export interface StellarRpcConfig {
  /** Base URL of the Stellar RPC endpoint. */
  url: string;
  /** Request timeout in milliseconds. Defaults to the client's built-in value. */
  timeoutMs?: number;
  /** Number of retry attempts for transient failures. Defaults to `0`. */
  retries?: number;
  /** Optional custom headers sent with every request (e.g. auth tokens). */
  headers?: Record<string, string>;
  /** Optional passphrase of the target network, used for validation. */
  networkPassphrase?: string;
}

/**
 * Error categories surfaced by {@link StellarRpcClient}.
 *
 * - `network`: transport failure, timeout, or unreachable endpoint.
 * - `http`: non-2xx HTTP response from the RPC server.
 * - `rpc`: JSON-RPC error object returned by the RPC server.
 * - `invalid-input`: request failed client-side validation.
 * - `parse`: response could not be decoded into the expected shape.
 */
export type StellarRpcErrorCode =
  | "network"
  | "http"
  | "rpc"
  | "invalid-input"
  | "parse";

/**
 * Structured error thrown by {@link StellarRpcClient} operations.
 *
 * @example
 * ```ts
 * try {
 *   await client.getHealth();
 * } catch (err) {
 *   if (err instanceof StellarRpcError && err.code === "network") {
 *     // retry later
 *   }
 * }
 * ```
 */
export interface StellarRpcError extends Error {
  /** Machine-readable error category. */
  code: StellarRpcErrorCode;
  /** HTTP status code, when the failure originated from an HTTP response. */
  status?: number;
  /** JSON-RPC error code, when the failure originated from an RPC error object. */
  rpcCode?: number;
  /** Underlying cause, if available. */
  cause?: unknown;
}

/**
 * Health status returned by the Stellar RPC `getHealth` method.
 */
export interface StellarRpcHealth {
  /** Overall health status reported by the node (e.g. `"healthy"`). */
  status: string;
  /** Latest ledger sequence known to the node, if reported. */
  latestLedger?: number;
  /** Oldest ledger sequence retained by the node, if reported. */
  oldestLedger?: number;
  /** Ledger close time in seconds since the epoch, if reported. */
  ledgerCloseTime?: number;
}

/**
 * Network metadata returned by the Stellar RPC `getNetwork` method.
 */
export interface StellarRpcNetwork {
  /** Network passphrase of the RPC node. */
  passphrase: string;
  /** Friendbot URL for the network, if available. */
  friendbotUrl?: string;
  /** Protocol version supported by the node. */
  protocolVersion?: number;
}

/**
 * Request payload for the Stellar RPC `getLatestLedger` method.
 */
export interface GetLatestLedgerRequest {
  /** Optional request identifier. */
  id?: string | number;
}

/**
 * Response payload for the Stellar RPC `getLatestLedger` method.
 */
export interface GetLatestLedgerResponse {
  /** Latest ledger sequence known to the node. */
  sequence: number;
  /** Ledger close time in seconds since the epoch. */
  closeTime?: number;
  /** Protocol version of the latest ledger. */
  protocolVersion?: number;
  /** Base fee in stroops for the latest ledger. */
  baseFeeInStroops?: number;
  /** Base reserve in stroops for the latest ledger. */
  baseReserveInStroops?: number;
}

/**
 * Request payload for the Stellar RPC `getLedgerEntries` method.
 */
export interface GetLedgerEntriesRequest {
  /** Base64-encoded XDR ledger keys to fetch. */
  keys: string[];
}

/**
 * A single ledger entry returned by `getLedgerEntries`.
 */
export interface LedgerEntryResult {
  /** Base64-encoded XDR ledger key. */
  key: string;
  /** Base64-encoded XDR ledger entry data. */
  xdr: string;
  /** Ledger sequence at which the entry was last modified. */
  lastModifiedLedgerSeq?: number;
  /** Ledger sequence at which the entry expires, if applicable. */
  liveUntilLedgerSeq?: number;
}

/**
 * Response payload for the Stellar RPC `getLedgerEntries` method.
 */
export interface GetLedgerEntriesResponse {
  /** Ledger entries found for the requested keys. */
  entries: LedgerEntryResult[];
  /** Latest ledger sequence known to the node at query time. */
  latestLedger: number;
}

/**
 * Request payload for the Stellar RPC `simulateTransaction` method.
 */
export interface SimulateTransactionRequest {
  /** Base64-encoded XDR transaction envelope to simulate. */
  transaction: string;
  /** Whether to include resource footprint diagnostics. Defaults to `false`. */
  includeFootprint?: boolean;
}

/**
 * Response payload for the Stellar RPC `simulateTransaction` method.
 */
export interface SimulateTransactionResponse {
  /** Latest ledger sequence known to the node at simulation time. */
  latestLedger: number;
  /** Minimum resource fee in stroops, if the simulation succeeded. */
  minResourceFee?: string;
  /** Base64-encoded XDR results for the simulated operations. */
  results?: string[];
  /** Error message when the simulation failed. */
  error?: string;
  /** Resource footprint touched by the simulation, if requested. */
  footprint?: SimulationFootprint;
}

/**
 * Request payload for the Stellar RPC `sendTransaction` method.
 */
export interface SendTransactionRequest {
  /** Base64-encoded XDR signed transaction envelope to submit. */
  transaction: string;
}

/**
 * Response payload for the Stellar RPC `sendTransaction` method.
 */
export interface SendTransactionResponse {
  /** Transaction hash (hex-encoded). */
  hash: string;
  /** Submission status (e.g. `"PENDING"`, `"DUPLICATE"`, `"ERROR"`). */
  status: string;
  /** Latest ledger sequence known to the node at submission time. */
  latestLedger?: number;
  /** Error result XDR when `status` is `"ERROR"`. */
  errorResultXdr?: string;
}

/**
 * Request payload for the Stellar RPC `getTransaction` method.
 */
export interface GetTransactionRequest {
  /** Transaction hash (hex-encoded) to look up. */
  hash: string;
}

/**
 * Response payload for the Stellar RPC `getTransaction` method.
 */
export interface GetTransactionResponse {
  /** Transaction status (e.g. `"SUCCESS"`, `"FAILED"`, `"NOT_FOUND"`). */
  status: string;
  /** Latest ledger sequence known to the node at query time. */
  latestLedger: number;
  /** Ledger sequence in which the transaction was included, if any. */
  ledger?: number;
  /** Base64-encoded XDR result when the transaction was included. */
  resultXdr?: string;
  /** Base64-encoded XDR result metadata when the transaction was included. */
  resultMetaXdr?: string;
}

/**
 * Typed client for the Stellar RPC (Soroban RPC) JSON-RPC API.
 *
 * Implementations must validate inputs before issuing requests and surface
 * failures as {@link StellarRpcError} instances.
 *
 * @example
 * ```ts
 * const client: StellarRpcClient = createStellarRpcClient({
 *   url: "https://soroban-testnet.stellar.org",
 * });
 * const health = await client.getHealth();
 * ```
 */
export interface StellarRpcClient {
  /** Returns the health status of the RPC node. */
  getHealth(): Promise<StellarRpcHealth>;
  /** Returns network metadata for the RPC node. */
  getNetwork(): Promise<StellarRpcNetwork>;
  /** Returns information about the latest ledger. */
  getLatestLedger(request?: GetLatestLedgerRequest): Promise<GetLatestLedgerResponse>;
  /** Fetches ledger entries for the given base64-encoded XDR keys. */
  getLedgerEntries(request: GetLedgerEntriesRequest): Promise<GetLedgerEntriesResponse>;
  /** Simulates a transaction without submitting it. */
  simulateTransaction(request: SimulateTransactionRequest): Promise<SimulateTransactionResponse>;
  /** Submits a signed transaction to the network. */
  sendTransaction(request: SendTransactionRequest): Promise<SendTransactionResponse>;
  /** Looks up the status of a previously submitted transaction. */
  getTransaction(request: GetTransactionRequest): Promise<GetTransactionResponse>;
}