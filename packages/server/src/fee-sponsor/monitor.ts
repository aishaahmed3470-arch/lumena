import type { StellarClient } from "@lumen/core";
import { logger } from "../logger.js";
import { sponsorBalanceXlm } from "../metrics.js";
import type { WebhookDispatcher } from "../webhook/dispatcher.js";

export interface SponsorAccountConfig {
  publicKey: string;
  minBalanceXlm?: number;
  /** When true the account is being rotated out: still monitored, but flagged as draining. */
  draining?: boolean;
}

export interface InternalSponsorshipRecord {
  publicKey: string;
  /** Total XLM currently reserved/sponsored according to internal records. */
  reservedXlm: number;
}

export interface SponsorReconciliationOpts {
  /** Enable periodic reconciliation of on-chain balances against internal records. Defaults to false. */
  enabled?: boolean;
  /** How often reconciliation runs, in milliseconds. Defaults to `pollIntervalMs`. */
  intervalMs?: number;
  /** Absolute XLM tolerance below which a difference is not reported. Defaults to 0. */
  toleranceXlm?: number;
  /** Provider returning internal sponsorship records keyed by sponsor public key. */
  recordProvider?: () => InternalSponsorshipRecord[] | Promise<InternalSponsorshipRecord[]>;
  /** Called whenever a discrepancy is detected. Errors are logged, not thrown. */
  onDiscrepancy?: (discrepancy: SponsorReconciliationDiscrepancy) => void | Promise<void>;
}

export interface SponsorReconciliationDiscrepancy {
  publicKey: string;
  /** On-chain native balance in XLM. */
  onChainBalanceXlm: number;
  /** Reserved amount reported by internal records in XLM. */
  internalReservedXlm: number;
  /** onChainBalanceXlm - internalReservedXlm. */
  differenceXlm: number;
  toleranceXlm: number;
  timestamp: string;
}

export interface SponsorReconciliationResult {
  checkedAt: string;
  discrepancies: SponsorReconciliationDiscrepancy[];
  /** Accounts whose balance could not be loaded. */
  errors: Array<{ publicKey: string; message: string }>;
}

export interface SponsorTransactionActivity {
  /** ISO timestamp of the transaction. */
  timestamp: string;
  /** Amount of XLM funded (sponsored) by the sponsor in this transaction. */
  amountXlm: number;
}

export interface SponsorFundingForecastOpts {
  /** Lookback window in milliseconds used to derive recent activity. Defaults to 24 hours. */
  windowMs?: number;
  /** Projection horizon in milliseconds. Defaults to `windowMs`. */
  horizonMs?: number;
  /** Minimum number of activity samples required before a forecast is produced. Defaults to 1. */
  minSamples?: number;
  /** Provider returning recent sponsor transaction activity. */
  activityProvider?: () => SponsorTransactionActivity[] | Promise<SponsorTransactionActivity[]>;
}

export interface SponsorFundingForecast {
  publicKey: string;
  /** Start of the lookback window (ISO timestamp). */
  windowStart: string;
  /** End of the lookback window (ISO timestamp). */
  windowEnd: string;
  /** Number of valid activity samples considered. */
  sampleCount: number;
  /** Total XLM funded within the window. */
  totalFundedXlm: number;
  /** Average XLM funded per hour within the window. */
  averagePerHourXlm: number;
  /** Projected XLM needed over the horizon. */
  projectedNeedXlm: number;
  /** Current on-chain balance in XLM, when available. */
  currentBalanceXlm?: number;
  /** Projected balance after the horizon (currentBalanceXlm - projectedNeedXlm), when available. */
  projectedBalanceXlm?: number;
  /** True when there was insufficient or no history to produce a meaningful forecast. */
  insufficientHistory: boolean;
  /** True when the projected balance falls below the account's minimum threshold. */
  belowThreshold: boolean;
  /** Threshold used for the belowThreshold check. */
  thresholdXlm: number;
  timestamp: string;
}

export interface SponsorFundingForecastResult {
  checkedAt: string;
  forecasts: SponsorFundingForecast[];
  /** Accounts whose forecast could not be produced. */
  errors: Array<{ publicKey: string; message: string }>;
}

export interface SponsorMonitorOpts {
  client: StellarClient;
  sponsorPublicKey: string;
  minBalanceXlm?: number;
  pollIntervalMs?: number;
  onLowBalance?: (balance: number, threshold: number) => void | Promise<void>;
  webhookUrl?: string;
  webhookDispatcher?: WebhookDispatcher;
  /** Additional sponsor accounts to monitor alongside `sponsorPublicKey`. */
  sponsorAccounts?: SponsorAccountConfig[];
  /** Optional periodic reconciliation against internal sponsorship records. */
  reconciliation?: SponsorReconciliationOpts;
  /** Optional funding forecast configuration derived from recent transaction activity. */
  forecast?: SponsorFundingForecastOpts;
}

export interface CheckBalanceResult {
  balance: number;
  isLow: boolean;
  threshold: number;
  publicKey?: string;
  draining?: boolean;
}

export interface SponsorAccountState {
  publicKey: string;
  minBalanceXlm: number;
  draining: boolean;
  lastBalance?: number;
  lastIsLow?: boolean;
}

export class SponsorMonitorService {
  private client: StellarClient;
  private sponsorPublicKey: string;
  private minBalanceXlm: number;
  private pollIntervalMs: number;
  private onLowBalance?: (balance: number, threshold: number) => void | Promise<void>;
  private webhookUrl?: string;
  private webhookDispatcher?: WebhookDispatcher;
  private intervalId: NodeJS.Timeout | null = null;
  private reconciliationIntervalId: NodeJS.Timeout | null = null;
  private accounts: Map<string, SponsorAccountState> = new Map();
  private reconciliation: Required<
    Pick<SponsorReconciliationOpts, "enabled" | "intervalMs" | "toleranceXlm">
  > &
    Pick<SponsorReconciliationOpts, "recordProvider" | "onDiscrepancy">;
  private forecast: Required<Pick<SponsorFundingForecastOpts, "windowMs" | "horizonMs" | "minSamples">> &
    Pick<SponsorFundingForecastOpts, "activityProvider">;

  constructor(opts: SponsorMonitorOpts) {
    this.client = opts.client;
    this.sponsorPublicKey = opts.sponsorPublicKey;

    const envMinBalance = process.env.SPONSOR_MIN_BALANCE
      ? parseFloat(process.env.SPONSOR_MIN_BALANCE)
      : undefined;
    this.minBalanceXlm = opts.minBalanceXlm ?? envMinBalance ?? 50;

    const envPollInterval = process.env.SPONSOR_POLL_INTERVAL_MS
      ? parseInt(process.env.SPONSOR_POLL_INTERVAL_MS, 10)
      : undefined;
    this.pollIntervalMs = opts.pollIntervalMs ?? envPollInterval ?? 60000;

    this.onLowBalance = opts.onLowBalance;
    this.webhookUrl = opts.webhookUrl ?? process.env.SPONSOR_ALERT_WEBHOOK_URL;
    this.webhookDispatcher = opts.webhookDispatcher;

    // Register the primary sponsor account first, preserving single-account behaviour.
    this.accounts.set(this.sponsorPublicKey, {
      publicKey: this.sponsorPublicKey,
      minBalanceXlm: this.minBalanceXlm,
      draining: false,
    });

    for (const account of opts.sponsorAccounts ?? []) {
      if (!account.publicKey || this.accounts.has(account.publicKey)) continue;
      this.accounts.set(account.publicKey, {
        publicKey: account.publicKey,
        minBalanceXlm: account.minBalanceXlm ?? this.minBalanceXlm,
        draining: account.draining ?? false,
      });
    }

    const reconciliation = opts.reconciliation ?? {};
    const tolerance = reconciliation.toleranceXlm ?? 0;
    this.reconciliation = {
      enabled: reconciliation.enabled ?? false,
      intervalMs: reconciliation.intervalMs ?? this.pollIntervalMs,
      toleranceXlm: Number.isFinite(tolerance) && tolerance >= 0 ? tolerance : 0,
      recordProvider: reconciliation.recordProvider,
      onDiscrepancy: reconciliation.onDiscrepancy,
    };

    const forecast = opts.forecast ?? {};
    const defaultWindowMs = 24 * 60 * 60 * 1000;
    const windowMs =
      forecast.windowMs !== undefined && Number.isFinite(forecast.windowMs) && forecast.windowMs > 0
        ? forecast.windowMs
        : defaultWindowMs;
    const horizonMs =
      forecast.horizonMs !== undefined && Number.isFinite(forecast.horizonMs) && forecast.horizonMs > 0
        ? forecast.horizonMs
        : windowMs;
    const minSamples =
      forecast.minSamples !== undefined &&
      Number.isFinite(forecast.minSamples) &&
      forecast.minSamples >= 0
        ? Math.floor(forecast.minSamples)
        : 1;
    this.forecast = {
      windowMs,
      horizonMs,
      minSamples,
      activityProvider: forecast.activityProvider,
    };
  }

  /** Snapshot of all monitored sponsor accounts (including draining ones). */
  getAccounts(): SponsorAccountState[] {
    return Array.from(this.accounts.values()).map((a) => ({ ...a }));
  }

  /** Mark an account as draining (rotation out) or active again. */
  setDraining(publicKey: string, draining: boolean): boolean {
    const state = this.accounts.get(publicKey);
    if (!state) return false;
    state.draining = draining;
    return true;
  }

  get isRunning(): boolean {
    return this.intervalId !== null;
  }

  get isReconciliationRunning(): boolean {
    return this.reconciliationIntervalId !== null;
  }

  async checkBalance(): Promise<CheckBalanceResult> {
    try {
      return await this.checkAccountBalance(this.sponsorPublicKey);
    } catch (error) {
      logger.error(
        { error, sponsorPublicKey: this.sponsorPublicKey },
        "[SponsorMonitorService] Error loading sponsor account",
      );
      throw error;
    }
  }

  /** Check balances for every monitored sponsor account. Errors are logged, not thrown. */
  async checkAllBalances(): Promise<CheckBalanceResult[]> {
    const results: CheckBalanceResult[] = [];
    for (const state of this.accounts.values()) {
      try {
        results.push(await this.checkAccountBalance(state.publicKey));
      } catch (error) {
        logger.error(
          { error, sponsorPublicKey: state.publicKey },
          "[SponsorMonitorService] Error loading sponsor account",
        );
      }
    }
    return results;
  }

  /**
   * Reconcile on-chain sponsor balances against internal sponsorship records.
   * Never throws: provider and per-account load failures are captured in the result.
   */
  async reconcileBalances(): Promise<SponsorReconciliationResult> {
    const checkedAt = new Date().toISOString();
    const discrepancies: SponsorReconciliationDiscrepancy[] = [];
    const errors: Array<{ publicKey: string; message: string }> = [];

    if (!this.reconciliation.recordProvider) {
      logger.warn(
        "[SponsorMonitorService] Reconciliation requested without a recordProvider; skipping",
      );
      return { checkedAt, discrepancies, errors };
    }

    let records: InternalSponsorshipRecord[];
    try {
      records = await this.reconciliation.recordProvider();
    } catch (err) {
      logger.error({ err }, "[SponsorMonitorService] Failed to load internal sponsorship records");
      return { checkedAt, discrepancies, errors };
    }

    const reservedByKey = new Map<string, number>();
    for (const record of records ?? []) {
      if (!record?.publicKey) continue;
      const reserved = Number.isFinite(record.reservedXlm) ? record.reservedXlm : 0;
      reservedByKey.set(record.publicKey, (reservedByKey.get(record.publicKey) ?? 0) + reserved);
    }

    for (const publicKey of this.accounts.keys()) {
      try {
        const account = await this.client.horizon.loadAccount(publicKey);
        const nativeBalanceLine = account.balances.find((b) => b.asset_type === "native");
        const onChainBalanceXlm = nativeBalanceLine ? parseFloat(nativeBalanceLine.balance) : 0;
        const internalReservedXlm = reservedByKey.get(publicKey) ?? 0;
        const differenceXlm = onChainBalanceXlm - internalReservedXlm;

        if (Math.abs(differenceXlm) > this.reconciliation.toleranceXlm) {
          const discrepancy: SponsorReconciliationDiscrepancy = {
            publicKey,
            onChainBalanceXlm,
            internalReservedXlm,
            differenceXlm,
            toleranceXlm: this.reconciliation.toleranceXlm,
            timestamp: checkedAt,
          };
          discrepancies.push(discrepancy);

          logger.warn(
            { ...discrepancy },
            "[SponsorMonitorService] Sponsor balance discrepancy detected",
          );

          if (this.reconciliation.onDiscrepancy) {
            try {
              await this.reconciliation.onDiscrepancy(discrepancy);
            } catch (err) {
              logger.error(
                { err, publicKey },
                "[SponsorMonitorService] Error executing onDiscrepancy callback",
              );
            }
          }

          if (this.webhookDispatcher) {
            try {
              await this.webhookDispatcher.dispatch("balance.discrepancy", discrepancy);
            } catch (err) {
              logger.error(
                { err, publicKey },
                "[SponsorMonitorService] Failed to dispatch balance.discrepancy webhook event",
              );
            }
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        errors.push({ publicKey, message });
        logger.error(
          { err, publicKey },
          "[SponsorMonitorService] Error reconciling sponsor account",
        );
      }
    }

    return { checkedAt, discrepancies, errors };
  }

  /**
   * Forecast sponsor funding needs from recent transaction activity.
   * Never throws: provider and per-account load failures are captured in the result.
   * When no activity provider is configured, or history is empty/insufficient, the
   * forecast is returned with `insufficientHistory: true` and zeroed projections.
   */
  async forecastFunding(): Promise<SponsorFundingForecastResult> {
    const now = new Date();
    const checkedAt = now.toISOString();
    const forecasts: SponsorFundingForecast[] = [];
    const errors: Array<{ publicKey: string; message: string }> = [];

    let activity: SponsorTransactionActivity[] = [];
    if (this.forecast.activityProvider) {
      try {
        activity = (await this.forecast.activityProvider()) ?? [];
      } catch (err) {
        logger.error({ err }, "[SponsorMonitorService] Failed to load sponsor transaction activity");
        activity = [];
      }
    }

    const windowEndMs = now.getTime();
    const windowStartMs = windowEndMs - this.forecast.windowMs;
    const windowStart = new Date(windowStartMs).toISOString();

    const validActivity = activity.filter((entry) => {
      if (!entry || typeof entry.timestamp !== "string") return false;
      const ts = Date.parse(entry.timestamp);
      if (!Number.isFinite(ts)) return false;
      if (!Number.isFinite(entry.amountXlm) || entry.amountXlm < 0) return false;
      return ts >= windowStartMs && ts <= windowEndMs;
    });

    const totalFundedXlm = validActivity.reduce((sum, entry) => sum + entry.amountXlm, 0);
    const windowHours = this.forecast.windowMs / (60 * 60 * 1000);
    const averagePerHourXlm = windowHours > 0 ? totalFundedXlm / windowHours : 0;
    const horizonHours = this.forecast.horizonMs / (60 * 60 * 1000);
    const projectedNeedXlm = averagePerHourXlm * horizonHours;
    const insufficientHistory = validActivity.length < this.forecast.minSamples;

    for (const state of this.accounts.values()) {
      const publicKey = state.publicKey;
      const thresholdXlm = state.minBalanceXlm;
      let currentBalanceXlm: number | undefined;
      try {
        const account = await this.client.horizon.loadAccount(publicKey);
        const nativeBalanceLine = account.balances.find((b) => b.asset_type === "native");
        currentBalanceXlm = nativeBalanceLine ? parseFloat(nativeBalanceLine.balance) : 0;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        errors.push({ publicKey, message });
        logger.error(
          { err, publicKey },
          "[SponsorMonitorService] Error loading sponsor account for forecast",
        );
      }

      const effectiveNeed = insufficientHistory ? 0 : projectedNeedXlm;
      const projectedBalanceXlm =
        currentBalanceXlm !== undefined ? currentBalanceXlm - effectiveNeed : undefined;
      const belowThreshold =
        projectedBalanceXlm !== undefined ? projectedBalanceXlm < thresholdXlm : false;

      forecasts.push({
        publicKey,
        windowStart,
        windowEnd: checkedAt,
        sampleCount: validActivity.length,
        totalFundedXlm,
        averagePerHourXlm,
        projectedNeedXlm: effectiveNeed,
        currentBalanceXlm,
        projectedBalanceXlm,
        insufficientHistory,
        belowThreshold,
        thresholdXlm,
        timestamp: checkedAt,
      });
    }

    return { checkedAt, forecasts, errors };
  }

  private async checkAccountBalance(publicKey: string): Promise<CheckBalanceResult> {
    const state = this.accounts.get(publicKey);
    const threshold = state?.minBalanceXlm ?? this.minBalanceXlm;
    const draining = state?.draining ?? false;

    const account = await this.client.horizon.loadAccount(publicKey);
    const nativeBalanceLine = account.balances.find((b) => b.asset_type === "native");

    const balance = nativeBalanceLine ? parseFloat(nativeBalanceLine.balance) : 0;
    const isLow = balance < threshold;

    if (state) {
      state.lastBalance = balance;
      state.lastIsLow = isLow;
    }

    sponsorBalanceXlm.set(balance);

    if (isLow) {
      logger.warn(
        { sponsorPublicKey: publicKey, balance, minBalanceXlm: threshold, draining },
        `Sponsor account balance (${balance} XLM) is below minimum threshold (${threshold} XLM)${
          draining ? " [draining]" : ""
        }`,
      );

      if (this.onLowBalance) {
        try {
          await this.onLowBalance(balance, threshold);
        } catch (err) {
          logger.error(
            { err },
            "[SponsorMonitorService] Error executing onLowBalance alert callback",
          );
        }
      }

      if (this.webhookUrl) {
        try {
          await fetch(this.webhookUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              event: "sponsor_low_balance",
              sponsorPublicKey: publicKey,
              balance,
              threshold,
              draining,
              timestamp: new Date().toISOString(),
            }),
          });
        } catch (err) {
          logger.error({ err }, "[SponsorMonitorService] Failed to send webhook alert");
        }
      }

      if (this.webhookDispatcher) {
        try {
          await this.webhookDispatcher.dispatch("balance.low", {
            sponsorPublicKey: publicKey,
            balance,
            threshold,
            draining,
          });
        } catch (err) {
          logger.error(
            { err },
            "[SponsorMonitorService] Failed to dispatch balance.low webhook event",
          );
        }
      }
    }

    return { balance, isLow, threshold, publicKey, draining };
  }

  start(): void {
    if (this.intervalId) return;

    // Trigger initial check asynchronously
    this.checkAllBalances().catch(() => {});

    this.intervalId = setInterval(() => {
      this.checkAllBalances().catch(() => {});
    }, this.pollIntervalMs);

    if (this.reconciliation.enabled && this.reconciliation.recordProvider) {
      this.reconcileBalances().catch(() => {});
      this.reconciliationIntervalId = setInterval(() => {
        this.reconcileBalances().catch(() => {});
      }, this.reconciliation.intervalMs);
    }
  }

  stop(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.reconciliationIntervalId) {
      clearInterval(this.reconciliationIntervalId);
      this.reconciliationIntervalId = null;
    }
  }
}
