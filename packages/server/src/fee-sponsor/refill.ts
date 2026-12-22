export interface SponsorRefillOpts {
  targetBalanceXlm: number;
  transfer: (amountXlm: number) => Promise<void>;
  cooldownMs?: number;
  /**
   * Optional idempotency repository used to deduplicate refill transfers.
   * When omitted, the service falls back to in-memory tracking only.
   */
  idempotency?: SponsorRefillIdempotencyRepository;
}

/** Outcome of a refill attempt. */
export type SponsorRefillResult =
  | { status: 'transferred'; amountXlm: number; idempotencyKey?: string }
  | { status: 'replayed'; amountXlm: number; idempotencyKey: string }
  | { status: 'duplicate'; amountXlm: number; idempotencyKey?: string }
  | { status: 'skipped'; reason: SponsorRefillSkipReason };

export type SponsorRefillSkipReason =
  | 'above-threshold'
  | 'in-progress'
  | 'cooldown'
  | 'zero-amount';

export interface SponsorRefillRecord {
  idempotencyKey: string;
  fingerprint: string;
  amountXlm: number;
  recordedAt: number;
}

/**
 * Persistence boundary for refill idempotency. Implementations must be safe for
 * concurrent access and should return the previously recorded entry when a key
 * already exists.
 */
export interface SponsorRefillIdempotencyRepository {
  findByIdempotencyKey(key: string): Promise<SponsorRefillRecord | undefined>;
  findByFingerprint(fingerprint: string): Promise<SponsorRefillRecord | undefined>;
  record(entry: SponsorRefillRecord): Promise<void>;
}

export interface SponsorRefillRequest {
  balanceXlm: number;
  thresholdXlm: number;
  /** Caller-supplied idempotency key for this refill attempt. */
  idempotencyKey?: string;
  /** Stable fingerprint identifying the transfer (e.g. hash of destination + amount). */
  fingerprint?: string;
}

/**
 * Requests a treasury refill when the sponsor falls below its target balance.
 *
 * Failure semantics:
 * - If the idempotency repository reports an existing record for the supplied
 *   idempotency key, no transfer is attempted and `{ status: 'replayed' }` is
 *   returned.
 * - If the repository reports an existing record for the supplied fingerprint
 *   (with a different key), no transfer is attempted and
 *   `{ status: 'duplicate' }` is returned.
 * - If the transfer throws, the error propagates and no idempotency record is
 *   written, allowing a later retry with the same key.
 * - Cooldown and in-progress guards are evaluated before any repository lookup
 *   and preserve the previous boolean-style behavior via `refillIfLow`.
 */
export class SponsorRefillService {
  private readonly opts: SponsorRefillOpts;
  private lastRefillAt = 0;
  private refillInProgress = false;
  private readonly inMemoryRecords = new Map<string, SponsorRefillRecord>();
  private readonly inMemoryFingerprints = new Map<string, SponsorRefillRecord>();

  constructor(opts: SponsorRefillOpts) {
    this.opts = opts;
  }

  /**
   * Backwards-compatible entry point. Returns `true` when a new transfer was
   * performed, `false` for any skip, replay, or duplicate outcome.
   */
  async refillIfLow(balanceXlm: number, thresholdXlm: number): Promise<boolean> {
    const result = await this.refill({
      balanceXlm,
      thresholdXlm,
    });
    return result.status === 'transferred';
  }

  /** Performs a refill attempt and returns a typed result. */
  async refill(request: SponsorRefillRequest): Promise<SponsorRefillResult> {
    const { balanceXlm, thresholdXlm, idempotencyKey, fingerprint } = request;

    if (balanceXlm >= thresholdXlm) {
      return { status: 'skipped', reason: 'above-threshold' };
    }
    if (this.refillInProgress) {
      return { status: 'skipped', reason: 'in-progress' };
    }
    if (Date.now() - this.lastRefillAt < (this.opts.cooldownMs ?? 300_000)) {
      return { status: 'skipped', reason: 'cooldown' };
    }

    const amountXlm = Math.max(this.opts.targetBalanceXlm - balanceXlm, 0);
    if (amountXlm <= 0) {
      return { status: 'skipped', reason: 'zero-amount' };
    }

    if (idempotencyKey !== undefined) {
      const existing = await this.findByIdempotencyKey(idempotencyKey);
      if (existing !== undefined) {
        return { status: 'replayed', amountXlm: existing.amountXlm, idempotencyKey };
      }
    }

    if (fingerprint !== undefined) {
      const existing = await this.findByFingerprint(fingerprint);
      if (existing !== undefined) {
        return {
          status: 'duplicate',
          amountXlm: existing.amountXlm,
          idempotencyKey,
        };
      }
    }

    this.refillInProgress = true;
    try {
      await this.opts.transfer(amountXlm);
      this.lastRefillAt = Date.now();

      if (idempotencyKey !== undefined || fingerprint !== undefined) {
        const record: SponsorRefillRecord = {
          idempotencyKey: idempotencyKey ?? '',
          fingerprint: fingerprint ?? '',
          amountXlm,
          recordedAt: this.lastRefillAt,
        };
        await this.record(record);
      }

      return { status: 'transferred', amountXlm, idempotencyKey };
    } finally {
      this.refillInProgress = false;
    }
  }

  private async findByIdempotencyKey(
    key: string,
  ): Promise<SponsorRefillRecord | undefined> {
    if (this.opts.idempotency !== undefined) {
      return this.opts.idempotency.findByIdempotencyKey(key);
    }
    return this.inMemoryRecords.get(key);
  }

  private async findByFingerprint(
    fingerprint: string,
  ): Promise<SponsorRefillRecord | undefined> {
    if (this.opts.idempotency !== undefined) {
      return this.opts.idempotency.findByFingerprint(fingerprint);
    }
    return this.inMemoryFingerprints.get(fingerprint);
  }

  private async record(entry: SponsorRefillRecord): Promise<void> {
    if (this.opts.idempotency !== undefined) {
      await this.opts.idempotency.record(entry);
      return;
    }
    if (entry.idempotencyKey !== '') {
      this.inMemoryRecords.set(entry.idempotencyKey, entry);
    }
    if (entry.fingerprint !== '') {
      this.inMemoryFingerprints.set(entry.fingerprint, entry);
    }
  }
}