import {
  Operation,
  TransactionBuilder,
  Transaction,
  Account,
  BASE_FEE,
  xdr,
  rpc,
} from "@stellar/stellar-sdk";
import type {
  ContractInvocation,
  ContractSimulationResult,
} from "@lumen/types";
import type { StellarClient } from "../stellar/client.js";
import { fromScVal } from "./scval.js";
import { sc } from "./scval-builders.js";
import { withRetry, type RetryOptions } from "../../utils/retry.js";

/**
 * Error thrown when a Soroban simulation fails or exceeds configured resource
 * limits. Carries the simulation summary for inclusion in audit records.
 */
export class SorobanSimulationError extends Error {
  readonly summary: SorobanSimulationSummary;

  constructor(message: string, summary: SorobanSimulationSummary) {
    super(message);
    this.name = "SorobanSimulationError";
    this.summary = summary;
  }
}

/**
 * Arguments for the spend-policy contract's `spend` method.
 */
export interface SpendPolicySpendArgs {
  asset: string;
  amount: bigint | number | string;
  recipient?: string;
}

/**
 * Arguments for the spend-policy contract's `schedule_limit_change` method.
 */
export interface SpendPolicyScheduleLimitChangeArgs {
  asset: string;
  newLimit: bigint | number | string;
}

/**
 * Arguments for the spend-policy contract's `apply_pending_limit` method.
 */
export interface SpendPolicyApplyPendingLimitArgs {
  asset: string;
}

/**
 * Arguments for the ttl-manager contract's `extend_ttl_if_needed` method.
 */
export interface TtlManagerExtendArgs {
  thresholdLedgers: number;
  extendBy: number;
}

/**
 * Configurable resource limits applied to Soroban simulations before cosigning.
 */
export interface SorobanResourceLimits {
  /** Maximum allowed resource fee (in stroops) for a simulated transaction. */
  maxResourceFee?: bigint | number | string;
  /** Maximum allowed CPU instructions for a simulated transaction. */
  maxCpuInstructions?: number;
  /** Maximum allowed memory bytes for a simulated transaction. */
  maxMemoryBytes?: number;
}

/**
 * Summary of a Soroban simulation, including footprint size and resource usage.
 */
export interface SorobanSimulationSummary {
  successful: boolean;
  returnValue?: unknown;
  minResourceFee?: string;
  cpuInstructions?: number;
  memoryBytes?: number;
  /** Number of ledger entries in the read-only footprint. */
  readOnlyFootprintSize?: number;
  /** Number of ledger entries in the read-write footprint. */
  readWriteFootprintSize?: number;
  /** Total number of ledger entries in the footprint. */
  footprintSize?: number;
  error?: string;
}

/**
 * Configuration for {@link StellarRpcClient}.
 */
export interface StellarRpcClientConfig {
  /** Base URL of the Stellar RPC server (e.g. `https://soroban-testnet.stellar.org`). */
  rpcUrl: string;
  /** Network passphrase used to build and sign transactions. */
  networkPassphrase: string;
  /**
   * Optional per-request timeout in milliseconds. When omitted, the SDK
   * default is used. Must be a positive finite number when provided.
   */
  timeout?: number;
  /** Optional retry configuration applied to RPC calls. */
  retry?: RetryOptions;
}

/**
 * Error thrown when a Stellar RPC request fails. Wraps the underlying cause
 * and preserves the operation name for diagnostics.
 */
export class StellarRpcError extends Error {
  readonly operation: string;
  readonly cause?: unknown;

  constructor(operation: string, message: string, cause?: unknown) {
    super(message);
    this.name = "StellarRpcError";
    this.operation = operation;
    this.cause = cause;
  }
}

/**
 * Typed Stellar RPC client that wraps the SDK `rpc.Server` behind the network
 * adapter boundary. Provides configurable URL, timeout, retry, and consistent
 * error mapping for Soroban RPC operations.
 */
export class StellarRpcClient {
  readonly rpcUrl: string;
  readonly networkPassphrase: string;
  readonly timeout?: number;
  readonly server: rpc.Server;
  private readonly retry?: RetryOptions;

  constructor(config: StellarRpcClientConfig) {
    if (!config || typeof config.rpcUrl !== "string" || config.rpcUrl.trim() === "") {
      throw new StellarRpcError("constructor", "rpcUrl must be a non-empty string");
    }
    if (
      typeof config.networkPassphrase !== "string" ||
      config.networkPassphrase.trim() === ""
    ) {
      throw new StellarRpcError(
        "constructor",
        "networkPassphrase must be a non-empty string"
      );
    }
    if (
      config.timeout !== undefined &&
      (typeof config.timeout !== "number" ||
        !Number.isFinite(config.timeout) ||
        config.timeout <= 0)
    ) {
      throw new StellarRpcError(
        "constructor",
        "timeout must be a positive finite number"
      );
    }

    this.rpcUrl = config.rpcUrl;
    this.networkPassphrase = config.networkPassphrase;
    this.timeout = config.timeout;
    this.retry = config.retry;
    this.server = new rpc.Server(config.rpcUrl, {
      allowHttp: config.rpcUrl.startsWith("http://"),
    });
  }

  private async run<T>(operation: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await withRetry(fn, this.retry);
    } catch (err) {
      if (err instanceof StellarRpcError) {
        throw err;
      }
      const message =
        err instanceof Error ? err.message : "Unknown Stellar RPC error";
      throw new StellarRpcError(operation, message, err);
    }
  }

  /** Simulates a transaction against the RPC server. */
  async simulateTransaction(tx: Transaction): Promise<rpc.Api.SimulateTransactionResponse> {
    return this.run("simulateTransaction", () => this.server.simulateTransaction(tx));
  }

  /** Prepares a transaction (adds footprint and resource fees) via the RPC server. */
  async prepareTransaction(tx: Transaction): Promise<Transaction> {
    return this.run("prepareTransaction", () => this.server.prepareTransaction(tx));
  }

  /** Submits a signed transaction to the RPC server. */
  async sendTransaction(tx: Transaction): Promise<rpc.Api.SendTransactionResponse> {
    return this.run("sendTransaction", () => this.server.sendTransaction(tx));
  }

  /** Fetches the current status of a submitted transaction. */
  async getTransaction(
    hash: string
  ): Promise<rpc.Api.GetTransactionResponse> {
    if (typeof hash !== "string" || hash.trim() === "") {
      throw new StellarRpcError("getTransaction", "hash must be a non-empty string");
    }
    return this.run("getTransaction", () => this.server.getTransaction(hash));
  }

  /** Fetches the current ledger sequence from the RPC server. */
  async getLatestLedger(): Promise<rpc.Api.GetLatestLedgerResponse> {
    return this.run("getLatestLedger", () => this.server.getLatestLedger());
  }

  /** Fetches the health status of the RPC server. */
  async getHealth(): Promise<rpc.Api.GetHealthResponse> {
    return this.run("getHealth", () => this.server.getHealth());
  }
}

export class ContractClient {
  readonly client: StellarClient;

  constructor(client: StellarClient) {
    this.client = client;
  }

  /**
   * Pre-flight simulation helper used by the cosigner. Accepts either a built
   * `Transaction` or a base64-encoded transaction envelope XDR and returns a
   * normalized simulation summary (including footprint size and error).
   */
  async simulateTransaction(
    txOrXdr: Transaction | string
  ): Promise<SorobanSimulationSummary> {
    const tx =
      typeof txOrXdr === "string"
        ? TransactionBuilder.fromXDR(
            txOrXdr,
            this.client.networkPassphrase
          ) as Transaction
        : txOrXdr;

    const simResponse = await this.client.rpc.simulateTransaction(tx);
    const sim = simResponse as any;
    const isSuccess =
      rpc.Api.isSimulationSuccess(simResponse) ||
      (sim && sim.result?.retval !== undefined);

    const footprint = sim?.transactionData?.resources?.footprint;
    const readOnly = footprint?.readOnly ?? [];
    const readWrite = footprint?.readWrite ?? [];
    const readOnlyFootprintSize = Array.isArray(readOnly)
      ? readOnly.length
      : undefined;
    const readWriteFootprintSize = Array.isArray(readWrite)
      ? readWrite.length
      : undefined;
    const footprintSize =
      readOnlyFootprintSize !== undefined && readWriteFootprintSize !== undefined
        ? readOnlyFootprintSize + readWriteFootprintSize
        : undefined;

    if (isSuccess) {
      const retval = sim.result?.retval;
      return {
        successful: true,
        returnValue: retval ? fromScVal(retval) : undefined,
        minResourceFee: sim.minResourceFee?.toString(),
        cpuInstructions: sim.cost?.cpuInsns
          ? Number(sim.cost.cpuInsns)
          : undefined,
        memoryBytes: sim.cost?.memBytes ? Number(sim.cost.memBytes) : undefined,
        readOnlyFootprintSize,
        readWriteFootprintSize,
        footprintSize,
      };
    }

    return {
      successful: false,
      minResourceFee: sim.minResourceFee?.toString(),
      readOnlyFootprintSize,
      readWriteFootprintSize,
      footprintSize,
      error: sim?.error ?? sim?.result?.error ?? "Simulation failed",
    };
  }

  /**
   * Simulates an invocation and enforces configurable resource limits. Throws a
   * `SorobanSimulationError` when the simulation fails or exceeds policy.
   */
  async simulateWithLimits(
    invocation: ContractInvocation,
    limits: SorobanResourceLimits = {},
    sourceAddress?: string
  ): Promise<SorobanSimulationSummary> {
    const summary = await this.simulate(invocation, sourceAddress);
    this.enforceResourceLimits(summary, limits);
    return summary;
  }

  /**
   * Validates a simulation summary against the configured resource limits.
   */
  enforceResourceLimits(
    summary: SorobanSimulationSummary,
    limits: SorobanResourceLimits = {}
  ): void {
    if (!summary.successful) {
      throw new SorobanSimulationError(
        summary.error ?? "Simulation failed",
        summary
      );
    }

    if (limits.maxResourceFee !== undefined && summary.minResourceFee !== undefined) {
      const fee = BigInt(summary.minResourceFee);
      if (fee > BigInt(limits.maxResourceFee)) {
        throw new SorobanSimulationError(
          `Resource fee ${fee.toString()} exceeds limit ${BigInt(
            limits.maxResourceFee
          ).toString()}`,
          summary
        );
      }
    }

    if (
      limits.maxCpuInstructions !== undefined &&
      summary.cpuInstructions !== undefined &&
      summary.cpuInstructions > limits.maxCpuInstructions
    ) {
      throw new SorobanSimulationError(
        `CPU instructions ${summary.cpuInstructions} exceed limit ${limits.maxCpuInstructions}`,
        summary
      );
    }

    if (
      limits.maxMemoryBytes !== undefined &&
      summary.memoryBytes !== undefined &&
      summary.memoryBytes > limits.maxMemoryBytes
    ) {
      throw new SorobanSimulationError(
        `Memory bytes ${summary.memoryBytes} exceed limit ${limits.maxMemoryBytes}`,
        summary
      );
    }
  }

  /**
   * Converts a ContractInvocation into an xdr.Operation.
   */
  buildInvocationOperation(invocation: ContractInvocation): xdr.Operation {
    const scValArgs: xdr.ScVal[] = (invocation.args ?? []).map((arg) =>
      sc.from(arg)
    );

    return Operation.invokeContractFunction({
      contract: invocation.contractId,
      function: invocation.method,
      args: scValArgs,
    });
  }

  /**
   * Simulates a Soroban contract invocation without submitting it to the network.
   */
  async simulate(
    invocation: ContractInvocation,
    sourceAddress?: string,
    options?: RetryOptions
  ): Promise<ContractSimulationResult> {
    const source = sourceAddress ?? "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
    const dummyAccount = new Account(source, "0");
    const op = this.buildInvocationOperation(invocation);

    const tx = new TransactionBuilder(dummyAccount, {
      fee: BASE_FEE,
      networkPassphrase: this.client.networkPassphrase,
    })
      .addOperation(op)
      .setTimeout(180)
      .build();

    const simResponse = await withRetry(
      () => this.client.rpc.simulateTransaction(tx),
      options
    );
    const sim = simResponse as any;
    const isSuccess =
      rpc.Api.isSimulationSuccess(simResponse) || (sim && sim.result?.retval !== undefined);

    if (isSuccess) {
      const retval = sim.result?.retval;
      return {
        successful: true,
        returnValue: retval ? fromScVal(retval) : undefined,
        minResourceFee: sim.minResourceFee?.toString(),
        cpuInstructions: sim.cost?.cpuInsns
          ? Number(sim.cost.cpuInsns)
          : undefined,
        memoryBytes: sim.cost?.memBytes ? Number(sim.cost.memBytes) : undefined,
      };
    }

    return {
      successful: false,
      error: sim?.error ?? sim?.result?.error ?? "Simulation failed",
    };
  }

  /**
   * Builds and simulates a prepared Soroban contract transaction ready for signing.
   */
  async buildTransaction(opts: {
    sourceAddress: string;
    invocation: ContractInvocation;
    fee?: string;
    timeoutSeconds?: number;
    retry?: RetryOptions;
  }): Promise<Transaction> {
    const account = await withRetry(
      () => this.client.horizon.loadAccount(opts.sourceAddress),
      opts.retry
    );
    const op = this.buildInvocationOperation(opts.invocation);

    const tx = new TransactionBuilder(account, {
      fee: opts.fee ?? BASE_FEE,
      networkPassphrase: this.client.networkPassphrase,
    })
      .addOperation(op)
      .setTimeout(opts.timeoutSeconds ?? 180)
      .build();

    return (await withRetry(
      () => this.client.rpc.prepareTransaction(tx),
      opts.retry
    )) as Transaction;
  }

  /**
   * Builds a typed invocation for the spend-policy contract's `spend` method.
   */
  buildSpendPolicySpendInvocation(
    contractId: string,
    args: SpendPolicySpendArgs
  ): ContractInvocation {
    const scArgs: xdr.ScVal[] = [sc.address(args.asset), sc.i128(args.amount)];
    if (args.recipient !== undefined) {
      scArgs.push(sc.address(args.recipient));
    }
    return {
      contractId,
      method: "spend",
      args: scArgs,
    };
  }

  /**
   * Builds a typed invocation for the spend-policy contract's
   * `schedule_limit_change` method (subject to the 24-hour delay).
   */
  buildSpendPolicyScheduleLimitChangeInvocation(
    contractId: string,
    args: SpendPolicyScheduleLimitChangeArgs
  ): ContractInvocation {
    return {
      contractId,
      method: "schedule_limit_change",
      args: [sc.address(args.asset), sc.i128(args.newLimit)],
    };
  }

  /**
   * Builds a typed invocation for the spend-policy contract's
   * `apply_pending_limit` method.
   */
  buildSpendPolicyApplyPendingLimitInvocation(
    contractId: string,
    args: SpendPolicyApplyPendingLimitArgs
  ): ContractInvocation {
    return {
      contractId,
      method: "apply_pending_limit",
      args: [sc.address(args.asset)],
    };
  }

  /**
   * Builds a typed invocation for the ttl-manager contract's
   * `extend_ttl_if_needed` method.
   */
  buildTtlManagerExtendInvocation(
    contractId: string,
    args: TtlManagerExtendArgs
  ): ContractInvocation {
    return {
      contractId,
      method: "extend_ttl_if_needed",
      args: [sc.u32(args.thresholdLedgers), sc.u32(args.extendBy)],
    };
  }

  /**
   * Simulates the spend-policy contract's `spend` method.
   */
  async simulateSpendPolicySpend(
    contractId: string,
    args: SpendPolicySpendArgs,
    sourceAddress?: string,
    options?: RetryOptions
  ): Promise<ContractSimulationResult> {
    return this.simulate(
      this.buildSpendPolicySpendInvocation(contractId, args),
      sourceAddress,
      options
    );
  }

  /**
   * Simulates the spend-policy contract's `schedule_limit_change` method.
   */
  async simulateSpendPolicyScheduleLimitChange(
    contractId: string,
    args: SpendPolicyScheduleLimitChangeArgs,
    sourceAddress?: string,
    options?: RetryOptions
  ): Promise<ContractSimulationResult> {
    return this.simulate(
      this.buildSpendPolicyScheduleLimitChangeInvocation(contractId, args),
      sourceAddress,
      options
    );
  }

  /**
   * Simulates the spend-policy contract's `apply_pending_limit` method.
   */
  async simulateSpendPolicyApplyPendingLimit(
    contractId: string,
    args: SpendPolicyApplyPendingLimitArgs,
    sourceAddress?: string,
    options?: RetryOptions
  ): Promise<ContractSimulationResult> {
    return this.simulate(
      this.buildSpendPolicyApplyPendingLimitInvocation(contractId, args),
      sourceAddress,
      options
    );
  }

  /**
   * Simulates the ttl-manager contract's `extend_ttl_if_needed` method.
   */
  async simulateTtlManagerExtend(
    contractId: string,
    args: TtlManagerExtendArgs,
    sourceAddress?: string,
    options?: RetryOptions
  ): Promise<ContractSimulationResult> {
    return this.simulate(
      this.buildTtlManagerExtendInvocation(contractId, args),
      sourceAddress,
      options
    );
  }

  /**
   * Builds a prepared transaction for the spend-policy contract's `spend` method.
   */
  async buildSpendPolicySpendTransaction(opts: {
    sourceAddress: string;
    contractId: string;
    args: SpendPolicySpendArgs;
    fee?: string;
    timeoutSeconds?: number;
    retry?: RetryOptions;
  }): Promise<Transaction> {
    return this.buildTransaction({
      sourceAddress: opts.sourceAddress,
      invocation: this.buildSpendPolicySpendInvocation(opts.contractId, opts.args),
      fee: opts.fee,
      timeoutSeconds: opts.timeoutSeconds,
      retry: opts.retry,
    });
  }

  /**
   * Builds a prepared transaction for the spend-policy contract's
   * `schedule_limit_change` method.
   */
  async buildSpendPolicyScheduleLimitChangeTransaction(opts: {
    sourceAddress: string;
    contractId: string;
    args: SpendPolicyScheduleLimitChangeArgs;
    fee?: string;
    timeoutSeconds?: number;
    retry?: RetryOptions;
  }): Promise<Transaction> {
    return this.buildTransaction({
      sourceAddress: opts.sourceAddress,
      invocation: this.buildSpendPolicyScheduleLimitChangeInvocation(
        opts.contractId,
        opts.args
      ),
      fee: opts.fee,
      timeoutSeconds: opts.timeoutSeconds,
      retry: opts.retry,
    });
  }

  /**
   * Builds a prepared transaction for the spend-policy contract's
   * `apply_pending_limit` method.
   */
  async buildSpendPolicyApplyPendingLimitTransaction(opts: {
    sourceAddress: string;
    contractId: string;
    args: SpendPolicyApplyPendingLimitArgs;
    fee?: string;
    timeoutSeconds?: number;
    retry?: RetryOptions;
  }): Promise<Transaction> {
    return this.buildTransaction({
      sourceAddress: opts.sourceAddress,
      invocation: this.buildSpendPolicyApplyPendingLimitInvocation(
        opts.contractId,
        opts.args
      ),
      fee: opts.fee,
      timeoutSeconds: opts.timeoutSeconds,
      retry: opts.retry,
    });
  }

  /**
   * Builds a prepared transaction for the ttl-manager contract's
   * `extend_ttl_if_needed` method.
   */
  async buildTtlManagerExtendTransaction(opts: {
    sourceAddress: string;
    contractId: string;
    args: TtlManagerExtendArgs;
    fee?: string;
    timeoutSeconds?: number;
    retry?: RetryOptions;
  }): Promise<Transaction> {
    return this.buildTransaction({
      sourceAddress: opts.sourceAddress,
      invocation: this.buildTtlManagerExtendInvocation(opts.contractId, opts.args),
      fee: opts.fee,
      timeoutSeconds: opts.timeoutSeconds,
      retry: opts.retry,
    });
  }
}
