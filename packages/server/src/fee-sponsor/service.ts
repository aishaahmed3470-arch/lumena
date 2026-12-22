import { TransactionBuilder, Transaction, Keypair, xdr } from "@stellar/stellar-sdk";
import type { Signer } from "@lumen/types";
import type { StellarClient } from "@lumen/core";
import type { WebhookDispatcher } from "../webhook/dispatcher.js";
import { trackOperation } from "../lifecycle.js";
import type { SequenceAllocator, SequenceReservation } from "./sequence-allocator.js";
import {
  forecastSponsorFunding,
  DEFAULT_FORECAST_WINDOW_MS,
  DEFAULT_FORECAST_HORIZON_MS,
  DEFAULT_FORECAST_MIN_SAMPLES,
  type SponsorFundingForecast,
  type SponsorFundingForecastOptions,
} from "./funding-forecast.js";

/** Default maximum fee (in stroops) the sponsor will ever pay for a fee-bump. */
export const DEFAULT_MAX_FEE_STROOPS = 10_000_000;

/** Default tolerance (in stroops) allowed when reconciling sponsor balances. */
export const DEFAULT_RECONCILE_TOLERANCE_STROOPS = 0;

/** Default window (ms) during which a top-up idempotency key is honoured. */
export const DEFAULT_TOPUP_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

/** Default withdrawal amount (in stroops) above which approvals are required. */
export const DEFAULT_WITHDRAWAL_APPROVAL_THRESHOLD_STROOPS = 0;

/** Default number of distinct approvals required for withdrawals over threshold. */
export const DEFAULT_WITHDRAWAL_REQUIRED_APPROVALS = 2;

/** Thrown when a fee-bump would exceed the configured maximum fee cap. */
export class FeeCapExceededError extends Error {
  readonly fee: number;
  readonly maxFeeStroops: number;

  constructor(fee: number, maxFeeStroops: number) {
    super(
      `Fee-bump fee ${fee} stroops exceeds maximum allowed ${maxFeeStroops} stroops`,
    );
    this.name = "FeeCapExceededError";
    this.fee = fee;
    this.maxFeeStroops = maxFeeStroops;
  }
}

/** Thrown when a sponsor balance cannot be reconciled within tolerance. */
export class SponsorReconciliationError extends Error {
  readonly discrepancies: SponsorBalanceDiscrepancy[];

  constructor(discrepancies: SponsorBalanceDiscrepancy[]) {
    super(
      `Sponsor balance reconciliation failed with ${discrepancies.length} discrepanc${discrepancies.length === 1 ? "y" : "ies"}`,
    );
    this.name = "SponsorReconciliationError";
    this.discrepancies = discrepancies;
  }
}

/** Thrown when a top-up reuses an idempotency key with a different payload. */
export class TopUpIdempotencyConflictError extends Error {
  readonly idempotencyKey: string;

  constructor(idempotencyKey: string) {
    super(
      `Top-up idempotency key "${idempotencyKey}" was already used with a different payload`,
    );
    this.name = "TopUpIdempotencyConflictError";
    this.idempotencyKey = idempotencyKey;
  }
}

/** Thrown when a top-up transfer matches a previously recorded transfer. */
export class DuplicateTransferError extends Error {
  readonly fingerprint: string;
  readonly existingTransferId: string;

  constructor(fingerprint: string, existingTransferId: string) {
    super(
      `Duplicate sponsor transfer detected (fingerprint ${fingerprint}, existing transfer ${existingTransferId})`,
    );
    this.name = "DuplicateTransferError";
    this.fingerprint = fingerprint;
    this.existingTransferId = existingTransferId;
  }
}

/** Thrown when a sponsor account cannot be resolved for a network/workload. */
export class SponsorSelectionError extends Error {
  readonly network?: string;
  readonly workload?: string;

  constructor(message: string, network?: string, workload?: string) {
    super(message);
    this.name = "SponsorSelectionError";
    this.network = network;
    this.workload = workload;
  }
}

/** Thrown when a sponsor withdrawal lacks the required approvals. */
export class WithdrawalApprovalRequiredError extends Error {
  readonly required: number;
  readonly received: number;
  readonly amountStroops: number;

  constructor(required: number, received: number, amountStroops: number) {
    super(
      `Sponsor withdrawal of ${amountStroops} stroops requires ${required} approval(s), received ${received}`,
    );
    this.name = "WithdrawalApprovalRequiredError";
    this.required = required;
    this.received = received;
    this.amountStroops = amountStroops;
  }
}

/** A single sponsor account entry in the rotation registry. */
export interface SponsorAccount {
  signer: Signer;
  weight: number;
  draining?: boolean;
  /** Optional network identifier this account is scoped to (e.g. "testnet"). */
  network?: string;
  /** Optional workload identifier this account is scoped to (e.g. "payments"). */
  workload?: string;
}

/** Internal sponsorship record used as the source of truth for reconciliation. */
export interface SponsorshipRecord {
  sponsorPublicKey: string;
  /** Total amount (in stroops) recorded as sponsored by internal bookkeeping. */
  totalSponsoredStroops: number;
  /** Optional network the record applies to. */
  network?: string;
}

/** A single balance discrepancy produced by reconciliation. */
export interface SponsorBalanceDiscrepancy {
  sponsorPublicKey: string;
  /** Balance reported by the network (stroops). */
  actualBalanceStroops: number;
  /** Balance expected from internal sponsorship records (stroops). */
  expectedBalanceStroops: number;
  /** Signed difference: actual - expected. */
  differenceStroops: number;
  /** Tolerance applied when the discrepancy was computed. */
  toleranceStroops: number;
  network?: string;
}

/** Result of reconciling sponsor balances against internal records. */
export interface SponsorReconciliationResult {
  reconciled: boolean;
  toleranceStroops: number;
  checked: number;
  discrepancies: SponsorBalanceDiscrepancy[];
}

/** Options for {@link FeeSponsorService.reconcileBalances}. */
export interface ReconcileBalancesOptions {
  /** Internal sponsorship records keyed by sponsor public key. */
  records: SponsorshipRecord[];
  /** Tolerance (stroops) within which a difference is not a discrepancy. */
  toleranceStroops?: number;
  /** Optional network filter; when set only matching records are checked. */
  network?: string;
  /**
   * When true (default) a failed reconciliation throws
   * {@link SponsorReconciliationError}. When false the typed result is
   * returned with `reconciled: false` so callers can alert without throwing.
   */
  throwOnDiscrepancy?: boolean;
}

/** Input for a sponsor top-up request. */
export interface SponsorTopUpRequest {
  /** Caller-supplied idempotency key. Required for replay protection. */
  idempotencyKey: string;
  sponsorPublicKey: string;
  amountStroops: number;
  /** Optional destination/transfer reference used in the fingerprint. */
  destination?: string;
  /** Optional network identifier. */
  network?: string;
  /** Optional workload identifier. */
  workload?: string;
}

/** Persisted record of an applied top-up. */
export interface SponsorTopUpRecord {
  id: string;
  idempotencyKey: string;
  fingerprint: string;
  sponsorPublicKey: string;
  amountStroops: number;
  destination?: string;
  network?: string;
  workload?: string;
  createdAt: number;
}

/** Typed outcome of a top-up request. */
export type SponsorTopUpResult =
  | { status: "applied"; record: SponsorTopUpRecord }
  | { status: "replayed"; record: SponsorTopUpRecord };

/** Options for {@link FeeSponsorService.recordTopUp}. */
export interface TopUpOptions {
  /** TTL (ms) for idempotency keys. Defaults to {@link DEFAULT_TOPUP_IDEMPOTENCY_TTL_MS}. */
  idempotencyTtlMs?: number;
  /** Clock injection for deterministic tests. Defaults to `Date.now`. */
  now?: () => number;
}

/** A single approval for a sponsor withdrawal. */
export interface WithdrawalApproval {
  approver: string;
  approvedAt?: number;
}

/** Input for a sponsor withdrawal request. */
export interface SponsorWithdrawalRequest {
  sponsorPublicKey: string;
  amountStroops: number;
  approvals?: WithdrawalApproval[];
  network?: string;
  workload?: string;
  reason?: string;
}

/** Audit record persisted for every withdrawal attempt. */
export interface SponsorWithdrawalAuditRecord {
  id: string;
  sponsorPublicKey: string;
  amountStroops: number;
  requiredApprovals: number;
  receivedApprovals: number;
  approved: boolean;
  approvers: string[];
  network?: string;
  workload?: string;
  reason?: string;
  createdAt: number;
}

/** Typed outcome of a withdrawal request. */
export interface SponsorWithdrawalResult {
  approved: boolean;
  audit: SponsorWithdrawalAuditRecord;
}

/** Options for {@link FeeSponsorService.requestWithdrawal}. */
export interface WithdrawalOptions {
  /** Amount (stroops) above which approvals are required. */
  approvalThresholdStroops?: number;
  /** Number of distinct approvals required above the threshold. */
  requiredApprovals?: number;
  /** Clock injection for deterministic tests. Defaults to `Date.now`. */
  now?: () => number;
}

/** Options for {@link FeeSponsorService.selectSponsorFor}. */
export interface SponsorSelectionOptions {
  network?: string;
  workload?: string;
  /** Deterministic draw in [0, 1). Defaults to `Math.random()`. */
  random?: () => number;
}

/** Options for {@link FeeSponsorService.forecastFunding}. */
export interface SponsorFundingForecastRequest
  extends Omit<SponsorFundingForecastOptions, "samples" | "now"> {
  /** Optional network filter applied to recorded transaction activity. */
  network?: string;
  /** Optional workload filter applied to recorded transaction activity. */
  workload?: string;
  /** Clock injection for deterministic tests. Defaults to the service clock. */
  now?: () => number;
}

function normalizeKeyPart(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function transferFingerprint(req: SponsorTopUpRequest): string {
  return [
    req.sponsorPublicKey,
    String(req.amountStroops),
    normalizeKeyPart(req.destination),
    normalizeKeyPart(req.network),
    normalizeKeyPart(req.workload),
  ].join("|");
}
=======

/** Thrown when a fee-bump would exceed the configured maximum fee cap. */
export class FeeCapExceededError extends Error {
  readonly fee: number;
  readonly maxFeeStroops: number;

  constructor(fee: number, maxFeeStroops: number) {
    super(
      `Fee-bump fee ${fee} stroops exceeds maximum allowed ${maxFeeStroops} stroops`,
    );
    this.name = "FeeCapExceededError";
    this.fee = fee;
    this.maxFeeStroops = maxFeeStroops;
  }
}

/**
 * Resolve the maximum fee cap from an explicit option or the
 * `MAX_FEE_STROOPS` env var, falling back to {@link DEFAULT_MAX_FEE_STROOPS}.
 */
function resolveMaxFeeStroops(explicit?: number): number {
  if (explicit !== undefined) return explicit;
  const fromEnv = process.env.MAX_FEE_STROOPS;
  if (fromEnv !== undefined && fromEnv.trim() !== "") {
    const parsed = Number(fromEnv);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return DEFAULT_MAX_FEE_STROOPS;
}

export interface FeeSponsorOpts {
  client: StellarClient;
  /**
   * Production: use an AwsKmsSigner. Dev/testnet: use an EnvSigner.
   *
   * Single-signer mode. Ignored when `sponsors` is provided. Kept for
   * backwards compatibility and treated as a one-entry registry with
   * weight 1.
   */
  signer?: Signer;
  /**
   * Multi-sponsor rotation registry. When provided, fee-bumps are assigned to
   * one of these accounts via weighted random selection (see
   * `selectSponsor`). Accounts flagged `draining` are never selected.
   */
  sponsors?: SponsorAccount[];
  baseFee?: string;
  /**
   * Maximum fee (in stroops) the sponsor will pay for a single fee-bump.
   * Defaults to `MAX_FEE_STROOPS` env var, then {@link DEFAULT_MAX_FEE_STROOPS}.
   */
  maxFeeStroops?: number;
  webhookDispatcher?: WebhookDispatcher;
  /**
   * Optional distributed sequence allocator. When provided, each fee-bump
   * transaction reserves a distinct sequence number so concurrent submissions
   * do not collide on the sponsor account sequence.
   */
  sequenceAllocator?: SequenceAllocator;
  /** Max attempts for the exponential-backoff retry on txBAD_SEQ. Default 5. */
  maxSubmitAttempts?: number;
  /** Base delay (ms) for exponential backoff. Default 100. */
  retryBaseDelayMs?: number;
  /** Called whenever a tx_bad_seq triggers an automatic resequence. */
  onResequence?: () => void;
  /** Tolerance (stroops) used by `reconcileBalances` when not overridden. */
  reconcileToleranceStroops?: number;
  /** TTL (ms) for top-up idempotency keys. */
  topUpIdempotencyTtlMs?: number;
  /** Withdrawal amount (stroops) above which approvals are required. */
  withdrawalApprovalThresholdStroops?: number;
  /** Distinct approvals required for withdrawals above the threshold. */
  withdrawalRequiredApprovals?: number;
  /** Clock injection used by top-up and withdrawal bookkeeping. */
  now?: () => number;
  /** Default lookback window (ms) for funding forecasts. */
  forecastWindowMs?: number;
  /** Default forecast horizon (ms) for funding forecasts. */
  forecastHorizonMs?: number;
  /** Minimum samples required before a forecast is produced. */
  forecastMinSamples?: number;
}

export class FeeSponsorService {
  private client: StellarClient;
  private sponsors: SponsorAccount[];
  private baseFee: string;
  private maxFeeStroops: number;
  private webhookDispatcher?: WebhookDispatcher;
  private sequenceAllocator?: SequenceAllocator;
  private maxSubmitAttempts: number;
  private retryBaseDelayMs: number;
  private overCapCount = 0;
  private resequenceCount = 0;
  private onResequence?: () => void;
  private reconcileToleranceStroops: number;
  private topUpIdempotencyTtlMs: number;
  private withdrawalApprovalThresholdStroops: number;
  private withdrawalRequiredApprovals: number;
  private now: () => number;
  private topUpsByKey = new Map<string, SponsorTopUpRecord>();
  private topUpsByFingerprint = new Map<string, SponsorTopUpRecord>();
  private withdrawalAudit: SponsorWithdrawalAuditRecord[] = [];
  private topUpCounter = 0;
  private withdrawalCounter = 0;
  private forecastWindowMs: number;
  private forecastHorizonMs: number;
  private forecastMinSamples: number;
  /** Recent sponsor fee spend samples (stroops) used for forecasting. */
  private feeSpendSamples: Array<{
    amountStroops: number;
    timestamp: number;
    network?: string;
    workload?: string;
  }> = [];

  constructor(opts: FeeSponsorOpts) {
    this.client = opts.client;

    // Build the sponsor registry. Multi-sponsor config takes precedence; the
    // legacy single `signer` is wrapped as a one-entry registry so existing
    // callers keep working unchanged.
    if (opts.sponsors && opts.sponsors.length > 0) {
      this.sponsors = opts.sponsors.map((s) => ({
        signer: s.signer,
        weight: s.weight,
        draining: s.draining ?? false,
        network: s.network,
        workload: s.workload,
      }));
    } else if (opts.signer) {
      this.sponsors = [{ signer: opts.signer, weight: 1, draining: false }];
    } else {
      throw new Error("FeeSponsorService requires either `signer` or `sponsors`");
    }

    for (const s of this.sponsors) {
      if (!(s.weight > 0)) {
        throw new Error(
          `Sponsor ${s.signer.publicKey()} has invalid weight ${s.weight}; weight must be > 0`,
        );
      }
    }

    this.baseFee = opts.baseFee ?? "1000000";
    this.maxFeeStroops = resolveMaxFeeStroops(opts.maxFeeStroops);
    this.webhookDispatcher = opts.webhookDispatcher;
    this.sequenceAllocator = opts.sequenceAllocator;
    this.maxSubmitAttempts = opts.maxSubmitAttempts ?? 5;
    this.retryBaseDelayMs = opts.retryBaseDelayMs ?? 100;
    this.onResequence = opts.onResequence;
    this.reconcileToleranceStroops =
      opts.reconcileToleranceStroops ?? DEFAULT_RECONCILE_TOLERANCE_STROOPS;
    this.topUpIdempotencyTtlMs =
      opts.topUpIdempotencyTtlMs ?? DEFAULT_TOPUP_IDEMPOTENCY_TTL_MS;
    this.withdrawalApprovalThresholdStroops =
      opts.withdrawalApprovalThresholdStroops ??
      DEFAULT_WITHDRAWAL_APPROVAL_THRESHOLD_STROOPS;
    this.withdrawalRequiredApprovals =
      opts.withdrawalRequiredApprovals ?? DEFAULT_WITHDRAWAL_REQUIRED_APPROVALS;
    this.now = opts.now ?? (() => Date.now());
    this.forecastWindowMs = opts.forecastWindowMs ?? DEFAULT_FORECAST_WINDOW_MS;
    this.forecastHorizonMs = opts.forecastHorizonMs ?? DEFAULT_FORECAST_HORIZON_MS;
    this.forecastMinSamples = opts.forecastMinSamples ?? DEFAULT_FORECAST_MIN_SAMPLES;
  }

  /** Number of automatic resequence events observed by this service. */
  get resequenceEvents(): number {
    return this.resequenceCount;
  }

  /** Current maximum fee cap (stroops). */
  get maxFee(): number {
    return this.maxFeeStroops;
  }

  /** Number of fee-bumps rejected for exceeding the cap (surge guard metric). */
  get feeCapExceededCount(): number {
    return this.overCapCount;
  }

  /**
   * Enforce the fee cap on a built fee-bump transaction. Increments the
   * over-cap metric and throws {@link FeeCapExceededError} when exceeded.
   */
  private enforceFeeCap(fee: number): void {
    if (!Number.isFinite(fee) || fee > this.maxFeeStroops) {
      this.overCapCount += 1;
      throw new FeeCapExceededError(fee, this.maxFeeStroops);
    }
  }

  /**
   * Public key of the first (or only) sponsor account. Retained for callers
   * that assume a single fee payer; prefer `sponsorPublicKeys` in multi-sponsor
   * deployments.
   */
  get publicKey(): string {
    return this.sponsors[0].signer.publicKey();
  }

  /** Public keys of every sponsor account in the registry. */
  get sponsorPublicKeys(): string[] {
    return this.sponsors.map((s) => s.signer.publicKey());
  }

  /**
   * Mark an account as draining so it stops receiving new fee-bumps. Used
   * during rotation: flag the old account, let in-flight transactions settle,
   * then remove it from config. Returns true if the account was found.
   */
  markDraining(publicKey: string): boolean {
    const account = this.sponsors.find((s) => s.signer.publicKey() === publicKey);
    if (!account) return false;
    account.draining = true;
    return true;
  }

  /** True when the given account is present and flagged as draining. */
  isDraining(publicKey: string): boolean {
    const account = this.sponsors.find((s) => s.signer.publicKey() === publicKey);
    return account?.draining ?? false;
  }

  /**
   * Weighted random selection over non-draining sponsor accounts.
   *
   * Algorithm: filter out accounts in drain mode, sum the remaining weights,
   * draw a uniform value in [0, totalWeight), then walk the candidates
   * subtracting each weight until the running total exceeds the draw. Each
   * account is therefore chosen with probability `weight / totalWeight`.
   *
   * Drain semantics: draining accounts are excluded from the candidate set,
   * so their weight is redistributed proportionally among the remaining
   * accounts. If every account is draining we fall back to the full registry
   * (still weighted) so the service keeps operating rather than failing hard;
   * this is logged via the thrown-free path and should be treated as a
   * misconfiguration to alert on.
   */
  selectSponsor(): SponsorAccount {
    const active = this.sponsors.filter((s) => !s.draining);
    const pool = active.length > 0 ? active : this.sponsors;
    const totalWeight = pool.reduce((sum, s) => sum + s.weight, 0);
    let draw = Math.random() * totalWeight;
    for (const account of pool) {
      draw -= account.weight;
      if (draw < 0) return account;
    }
    // Floating-point guard: return the last candidate.
    return pool[pool.length - 1];
  }

  /**
   * Deterministically select a sponsor account scoped to a network and/or
   * workload.
   *
   * Selection order:
   * 1. Accounts matching both `network` and `workload` (when both supplied).
   * 2. Accounts matching the supplied `network` (when only network supplied).
   * 3. Accounts matching the supplied `workload` (when only workload supplied).
   * 4. Accounts with no network/workload scope (the backwards-compatible
   *    default account).
   *
   * Within the chosen tier, draining accounts are excluded unless every
   * candidate is draining (mirroring {@link selectSponsor}). Selection is
   * weighted and deterministic for a given `random` draw.
   *
   * Failure semantics: throws {@link SponsorSelectionError} when no account
   * matches any tier (e.g. a network-scoped registry asked for an unknown
   * network with no unscoped default).
   */
  selectSponsorFor(opts: SponsorSelectionOptions = {}): SponsorAccount {
    const network = opts.network?.trim();
    const workload = opts.workload?.trim();
    const random = opts.random ?? Math.random;

    const matches = (s: SponsorAccount, n?: string, w?: string): boolean => {
      if (n !== undefined && normalizeKeyPart(s.network) !== normalizeKeyPart(n)) {
        return false;
      }
      if (w !== undefined && normalizeKeyPart(s.workload) !== normalizeKeyPart(w)) {
        return false;
      }
      return true;
    };

    const tiers: SponsorAccount[][] = [];
    if (network !== undefined && workload !== undefined) {
      tiers.push(this.sponsors.filter((s) => matches(s, network, workload)));
    }
    if (network !== undefined) {
      tiers.push(this.sponsors.filter((s) => matches(s, network, undefined)));
    }
    if (workload !== undefined) {
      tiers.push(this.sponsors.filter((s) => matches(s, undefined, workload)));
    }
    // Backwards-compatible default: unscoped accounts.
    tiers.push(this.sponsors.filter((s) => matches(s, undefined, undefined)));

    const candidates = tiers.find((tier) => tier.length > 0);
    if (!candidates) {
      throw new SponsorSelectionError(
        `No sponsor account configured for network=${network ?? "*"} workload=${workload ?? "*"}`,
        network,
        workload,
      );
    }

    const active = candidates.filter((s) => !s.draining);
    const pool = active.length > 0 ? active : candidates;
    const totalWeight = pool.reduce((sum, s) => sum + s.weight, 0);
    let draw = random() * totalWeight;
    for (const account of pool) {
      draw -= account.weight;
      if (draw < 0) return account;
    }
    return pool[pool.length - 1];
  }

  /**
   * Reconcile on-chain sponsor balances against internal sponsorship records.
   *
   * Expected balance for a sponsor is `record.totalSponsoredStroops`; the
   * actual balance is read from the network via `client`. A discrepancy is
   * recorded when `|actual - expected| > toleranceStroops`.
   *
   * Failure semantics:
   * - Records referencing an unknown sponsor account are reported as
   *   discrepancies with `actualBalanceStroops = 0`.
   * - When `throwOnDiscrepancy` is true (default) and any discrepancy is found,
   *   {@link SponsorReconciliationError} is thrown carrying the typed list.
   * - When `throwOnDiscrepancy` is false the typed result is returned with
   *   `reconciled: false`.
   */
  async reconcileBalances(
    opts: ReconcileBalancesOptions,
  ): Promise<SponsorReconciliationResult> {
    const tolerance = opts.toleranceStroops ?? this.reconcileToleranceStroops;
    if (!Number.isFinite(tolerance) || tolerance < 0) {
      throw new Error(`Invalid reconciliation tolerance: ${tolerance}`);
    }

    const records = opts.network
      ? opts.records.filter(
          (r) =>
            r.network === undefined ||
            normalizeKeyPart(r.network) === normalizeKeyPart(opts.network),
        )
      : opts.records;

    const discrepancies: SponsorBalanceDiscrepancy[] = [];
    for (const record of records) {
      if (!Number.isFinite(record.totalSponsoredStroops)) {
        throw new Error(
          `Invalid sponsorship record amount for ${record.sponsorPublicKey}`,
        );
      }
      const known = this.sponsors.some(
        (s) => s.signer.publicKey() === record.sponsorPublicKey,
      );
      let actual = 0;
      if (known) {
        const balance = await this.client.getAccountBalance(record.sponsorPublicKey);
        actual = Number(balance);
      }
      const difference = actual - record.totalSponsoredStroops;
      if (Math.abs(difference) > tolerance) {
        discrepancies.push({
          sponsorPublicKey: record.sponsorPublicKey,
          actualBalanceStroops: actual,
          expectedBalanceStroops: record.totalSponsoredStroops,
          differenceStroops: difference,
          toleranceStroops: tolerance,
          network: record.network ?? opts.network,
        });
      }
    }

    const result: SponsorReconciliationResult = {
      reconciled: discrepancies.length === 0,
      toleranceStroops: tolerance,
      checked: records.length,
      discrepancies,
    };

    if (!result.reconciled && opts.throwOnDiscrepancy !== false) {
      throw new SponsorReconciliationError(discrepancies);
    }
    return result;
  }

  /**
   * Record a sponsor top-up with idempotency and duplicate-transfer detection.
   *
   * Behaviour:
   * - A repeated `idempotencyKey` with an identical payload returns
   *   `{ status: "replayed", record }` without applying the top-up again.
   * - A repeated `idempotencyKey` with a different payload throws
   *   {@link TopUpIdempotencyConflictError}.
   * - A new key whose transfer fingerprint matches an existing transfer throws
   *   {@link DuplicateTransferError}.
   * - Idempotency keys expire after `idempotencyTtlMs`; expired keys are
   *   evicted before evaluation.
   */
  recordTopUp(
    req: SponsorTopUpRequest,
    opts: TopUpOptions = {},
  ): SponsorTopUpResult {
    if (!req.idempotencyKey || req.idempotencyKey.trim() === "") {
      throw new Error("Top-up requires a non-empty idempotencyKey");
    }
    if (!Number.isFinite(req.amountStroops) || req.amountStroops <= 0) {
      throw new Error(`Invalid top-up amount: ${req.amountStroops}`);
    }
    if (!req.sponsorPublicKey || req.sponsorPublicKey.trim() === "") {
      throw new Error("Top-up requires a sponsorPublicKey");
    }

    const now = (opts.now ?? this.now)();
    const ttl = opts.idempotencyTtlMs ?? this.topUpIdempotencyTtlMs;
    this.evictExpiredTopUps(now, ttl);

    const fingerprint = transferFingerprint(req);
    const existingByKey = this.topUpsByKey.get(req.idempotencyKey);
    if (existingByKey) {
      if (existingByKey.fingerprint !== fingerprint) {
        throw new TopUpIdempotencyConflictError(req.idempotencyKey);
      }
      return { status: "replayed", record: existingByKey };
    }

    const existingByFingerprint = this.topUpsByFingerprint.get(fingerprint);
    if (existingByFingerprint) {
      throw new DuplicateTransferError(fingerprint, existingByFingerprint.id);
    }

    this.topUpCounter += 1;
    const record: SponsorTopUpRecord = {
      id: `topup_${this.topUpCounter}`,
      idempotencyKey: req.idempotencyKey,
      fingerprint,
      sponsorPublicKey: req.sponsorPublicKey,
      amountStroops: req.amountStroops,
      destination: req.destination,
      network: req.network,
      workload: req.workload,
      createdAt: now,
    };
    this.topUpsByKey.set(record.idempotencyKey, record);
    this.topUpsByFingerprint.set(fingerprint, record);
    return { status: "applied", record };
  }

  private evictExpiredTopUps(now: number, ttl: number): void {
    if (!Number.isFinite(ttl) || ttl <= 0) return;
    for (const [key, record] of this.topUpsByKey) {
      if (now - record.createdAt > ttl) {
        this.topUpsByKey.delete(key);
        if (this.topUpsByFingerprint.get(record.fingerprint)?.id === record.id) {
          this.topUpsByFingerprint.delete(record.fingerprint);
        }
      }
    }
  }

  /**
   * Request a sponsor withdrawal, enforcing approval thresholds and writing an
   * audit record for every attempt (approved or rejected).
   *
   * Behaviour:
   * - Withdrawals at or below `approvalThresholdStroops` are approved without
   *   approvals.
   * - Withdrawals above the threshold require `requiredApprovals` distinct
   *   approvers; duplicate approver ids are counted once.
   * - Every attempt appends a {@link SponsorWithdrawalAuditRecord} to
   *   `withdrawalAuditRecords`.
   * - When approvals are insufficient, {@link WithdrawalApprovalRequiredError}
   *   is thrown after the audit record is written.
   */
  requestWithdrawal(
    req: SponsorWithdrawalRequest,
    opts: WithdrawalOptions = {},
  ): SponsorWithdrawalResult {
    if (!Number.isFinite(req.amountStroops) || req.amountStroops <= 0) {
      throw new Error(`Invalid withdrawal amount: ${req.amountStroops}`);
    }
    if (!req.sponsorPublicKey || req.sponsorPublicKey.trim() === "") {
      throw new Error("Withdrawal requires a sponsorPublicKey");
    }

    const threshold =
      opts.approvalThresholdStroops ?? this.withdrawalApprovalThresholdStroops;
    const required =
      opts.requiredApprovals ?? this.withdrawalRequiredApprovals;
    if (!Number.isFinite(threshold) || threshold < 0) {
      throw new Error(`Invalid withdrawal approval threshold: ${threshold}`);
    }
    if (!Number.isInteger(required) || required < 0) {
      throw new Error(`Invalid required approvals: ${required}`);
    }

    const approvers = Array.from(
      new Set((req.approvals ?? []).map((a) => a.approver).filter((a) => a.trim() !== "")),
    );
    const needsApproval = req.amountStroops > threshold;
    const requiredCount = needsApproval ? required : 0;
    const approved = approvers.length >= requiredCount;

    this.withdrawalCounter += 1;
    const audit: SponsorWithdrawalAuditRecord = {
      id: `withdrawal_${this.withdrawalCounter}`,
      sponsorPublicKey: req.sponsorPublicKey,
      amountStroops: req.amountStroops,
      requiredApprovals: requiredCount,
      receivedApprovals: approvers.length,
      approved,
      approvers,
      network: req.network,
      workload: req.workload,
      reason: req.reason,
      createdAt: (opts.now ?? this.now)(),
    };
    this.withdrawalAudit.push(audit);

    if (!approved) {
      throw new WithdrawalApprovalRequiredError(
        requiredCount,
        approvers.length,
        req.amountStroops,
      );
    }
    return { approved, audit };
  }

  /** All withdrawal audit records written by this service, oldest first. */
  get withdrawalAuditRecords(): SponsorWithdrawalAuditRecord[] {
    return [...this.withdrawalAudit];
  }

  /**
   * Record a sponsor fee-spend sample for funding forecasting. Called
   * internally after each successful fee-bump submission; exposed so callers
   * can seed activity from external sources (e.g. historical ledgers).
   */
  recordFeeSpend(
    amountStroops: number,
    meta: { network?: string; workload?: string; timestamp?: number } = {},
  ): void {
    if (!Number.isFinite(amountStroops) || amountStroops < 0) {
      throw new Error(`Invalid fee spend amount: ${amountStroops}`);
    }
    this.feeSpendSamples.push({
      amountStroops,
      timestamp: meta.timestamp ?? this.now(),
      network: meta.network,
      workload: meta.workload,
    });
  }

  /**
   * Forecast sponsor funding needs from recent transaction activity.
   *
   * Behaviour:
   * - Uses fee-spend samples recorded within `windowMs` (default
   *   {@link DEFAULT_FORECAST_WINDOW_MS}) to project spend over `horizonMs`
   *   (default {@link DEFAULT_FORECAST_HORIZON_MS}).
   * - Samples may be filtered by `network` and/or `workload`.
   * - When fewer than `minSamples` (default
   *   {@link DEFAULT_FORECAST_MIN_SAMPLES}) samples are available, the
   *   forecast is returned with `sufficientData: false` rather than throwing.
   * - Invalid numeric options (non-finite or negative window/horizon, or a
   *   non-positive minSamples) throw a plain `Error`.
   */
  forecastFunding(
    req: SponsorFundingForecastRequest = {},
  ): SponsorFundingForecast {
    const windowMs = req.windowMs ?? this.forecastWindowMs;
    const horizonMs = req.horizonMs ?? this.forecastHorizonMs;
    const minSamples = req.minSamples ?? this.forecastMinSamples;
    if (!Number.isFinite(windowMs) || windowMs <= 0) {
      throw new Error(`Invalid forecast window: ${windowMs}`);
    }
    if (!Number.isFinite(horizonMs) || horizonMs <= 0) {
      throw new Error(`Invalid forecast horizon: ${horizonMs}`);
    }
    if (!Number.isInteger(minSamples) || minSamples <= 0) {
      throw new Error(`Invalid forecast minSamples: ${minSamples}`);
    }

    const now = (req.now ?? this.now)();
    const network = req.network?.trim();
    const workload = req.workload?.trim();
    const samples = this.feeSpendSamples
      .filter((s) => now - s.timestamp <= windowMs)
      .filter(
        (s) =>
          network === undefined ||
          normalizeKeyPart(s.network) === normalizeKeyPart(network),
      )
      .filter(
        (s) =>
          workload === undefined ||
          normalizeKeyPart(s.workload) === normalizeKeyPart(workload),
      )
      .map((s) => ({ amountStroops: s.amountStroops, timestamp: s.timestamp }));

    return forecastSponsorFunding({
      ...req,
      samples,
      windowMs,
      horizonMs,
      minSamples,
      now: () => now,
    });
  }

  async wrapFeeBump(
    innerTxXdr: string,
    sequence?: string,
    sponsor?: SponsorAccount,
  ): Promise<string> {
    return trackOperation("fee-bump:wrap", async () => {
      const account = sponsor ?? this.selectSponsor();
      const parsed = TransactionBuilder.fromXDR(innerTxXdr, this.client.networkPassphrase);
      const innerTx = parsed instanceof Transaction ? parsed : null;
      if (!innerTx) {
        throw new Error("Expected a regular transaction, not a fee-bump");
      }

      // Build the fee-bump envelope.  buildFeeBumpTransaction derives the
      // fee-source account from a Keypair; we create a public-key-only Keypair
      // so the private key is never needed here.  Signing uses our Signer
      // abstraction so the private key stays in KMS / never in memory.
      const feeSourceKeypair = Keypair.fromPublicKey(account.signer.publicKey());
      const feeBump = TransactionBuilder.buildFeeBumpTransaction(
        feeSourceKeypair,
        this.baseFee,
        innerTx,
        this.client.networkPassphrase,
      );

      // Surge guard: reject before signing/submitting if the bumped fee would
      // exceed the configured cap, protecting the sponsor account.
      this.enforceFeeCap(Number(feeBump.fee));

      // Apply the reserved sequence number (if any) so concurrent fee-bumps
      // from the same sponsor account don't collide.
      if (sequence !== undefined) {
        feeBump.sequence = sequence;
      }

      // Sign via the abstracted Signer.
      const txHash = feeBump.hash();
      const signature = await account.signer.sign(txHash);
      const hint = feeSourceKeypair.rawPublicKey().slice(-4);

      feeBump.signatures.push(
        new xdr.DecoratedSignature({
          hint,
          signature: Buffer.from(signature),
        }),
      );

      return feeBump.toXDR();
    });
  }

  private isBadSeqError(err: unknown): boolean {
    const anyErr = err as { response?: { data?: { extras?: { result_codes?: { transaction?: string } } } }; message?: string };
    const code = anyErr?.response?.data?.extras?.result_codes?.transaction;
    if (code === "txBAD_SEQ" || code === "tx_bad_seq") return true;
    const msg = typeof anyErr?.message === "string" ? anyErr.message : "";
    return msg.includes("txBAD_SEQ") || msg.includes("tx_bad_seq");
  }

  private recordResequence(): void {
    this.resequenceCount += 1;
    try {
      this.onResequence?.();
    } catch {
      // Metrics hooks must never break submission.
    }
  }

  private async delay(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  async submit(innerTxXdr: string): Promise<{ hash: string; feeBumpHash: string }> {
    return trackOperation("fee-bump:submit", async () => {
      let lastError: unknown;
      let reservation: SequenceReservation | undefined;
      // tx_bad_seq resequencing is limited to exactly one retry, independent
      // of the general exponential-backoff attempt budget.
      let resequenced = false;

      const sponsor = this.selectSponsor();
      const sponsorKey = sponsor.signer.publicKey();

      for (let attempt = 0; attempt < this.maxSubmitAttempts; attempt++) {
        // Reserve a fresh sequence number for each attempt when an allocator
        // is configured. On retry after txBAD_SEQ we re-reserve.
        if (this.sequenceAllocator) {
          reservation = await this.sequenceAllocator.reserve(sponsorKey);
        }

        const feeBumpXdr = await this.wrapFeeBump(innerTxXdr, reservation?.sequence, sponsor);
        const parsed = TransactionBuilder.fromXDR(feeBumpXdr, this.client.networkPassphrase);

        // Re-enforce the cap on every attempt as a defense-in-depth guard.
        this.enforceFeeCap(Number(parsed.fee));

        let result: Awaited<ReturnType<StellarClient["horizon"]["submitTransaction"]>>;
        try {
          result = await this.client.horizon.submitTransaction(parsed);
        } catch (err) {
          if (this.isBadSeqError(err)) {
            // Roll back the reservation so the sequence can be reused.
            if (this.sequenceAllocator && reservation !== undefined) {
              await this.sequenceAllocator
                .rollback(sponsorKey, reservation.sequence)
                .catch(() => {});
            }
            reservation = undefined;

            // Automatic resequencing: refresh from the allocator, rebuild the
            // fee-bump envelope and retry exactly once.
            if (!resequenced) {
              resequenced = true;
              lastError = err;
              this.recordResequence();
              continue;
            }
          }
          throw err;
        }

        if (!result.successful) {
          throw new Error(`Fee-bump submission failed: ${result.hash}`);
        }

        // The sequence number has been consumed by the ledger: retire the
        // reservation so it is never handed out again.
        if (this.sequenceAllocator && reservation !== undefined) {
          await this.sequenceAllocator.commit(reservation.token).catch(() => {});
        }

        // Feed the funding forecast with the fee actually paid by the sponsor.
        this.recordFeeSpend(Number(parsed.fee), {
          network: sponsor.network,
          workload: sponsor.workload,
        });

        if (this.webhookDispatcher) {
          this.webhookDispatcher
            .dispatch("transaction.fee_bump.submitted", {
              feeSource: sponsorKey,
              hash: result.hash,
              feeBumpHash: result.hash,
            })
            .catch(() => {});

          this.webhookDispatcher
            .dispatch("transaction.sponsored", {
              feeSource: sponsorKey,
              hash: result.hash,
            })
            .catch(() => {});
        }

        return { hash: result.hash, feeBumpHash: result.hash };
      }

      throw lastError ?? new Error("Fee-bump submission failed after retries");
    });
  }
}
