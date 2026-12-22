import type { Keypair } from "@stellar/stellar-sdk";
import {
  TransactionBuilder,
  Operation,
  BASE_FEE,
} from "@stellar/stellar-sdk";
import type { StellarClient } from "./client.js";

export interface CreateAccountOpts {
  client: StellarClient;
  sponsorKeypair: Keypair;
  newAccountKeypair: Keypair;
  startingBalance?: string;
}

export async function createSponsoredAccount(opts: CreateAccountOpts): Promise<{
  hash: string;
  address: string;
}> {
  const { client, sponsorKeypair, newAccountKeypair, startingBalance = "10" } = opts;

  const sponsorAccount = await client.horizon.loadAccount(sponsorKeypair.publicKey());

  const tx = new TransactionBuilder(sponsorAccount, {
    fee: BASE_FEE,
    networkPassphrase: client.networkPassphrase,
  })
    .addOperation(
      Operation.beginSponsoringFutureReserves({
        sponsoredId: newAccountKeypair.publicKey(),
      })
    )
    .addOperation(
      Operation.createAccount({
        destination: newAccountKeypair.publicKey(),
        startingBalance,
      })
    )
    .addOperation(
      Operation.endSponsoringFutureReserves({
        source: newAccountKeypair.publicKey(),
      })
    )
    .setTimeout(180)
    .build();

  tx.sign(sponsorKeypair, newAccountKeypair);

  const result = await client.horizon.submitTransaction(tx);

  if (result.successful) {
    return { hash: result.hash, address: newAccountKeypair.publicKey() };
  }

  throw new Error(`Account creation failed: ${result.hash}`);
}

/**
 * Default maximum number of submission attempts performed by
 * {@link submitWithSequenceRecovery} (the initial attempt plus retries).
 */
export const DEFAULT_MAX_SEQUENCE_ATTEMPTS = 3;

/**
 * Maximum number of attempts accepted by {@link submitWithSequenceRecovery}.
 * Bounds retries so a persistently stale sequence cannot loop indefinitely.
 */
export const MAX_SEQUENCE_ATTEMPTS_LIMIT = 10;

/**
 * Minimal transaction-like object accepted by {@link submitWithSequenceRecovery}.
 * Both the Stellar SDK `Transaction` and `FeeBumpTransaction` satisfy this shape.
 */
export interface SequenceRecoverableTransaction {
  readonly sequence: string;
}

/**
 * Result returned by {@link submitWithSequenceRecovery}.
 */
export interface SequenceRecoveryResult<Tx extends SequenceRecoverableTransaction = SequenceRecoverableTransaction> {
  /** The transaction that was ultimately submitted (rebuilt on retry). */
  transaction: Tx;
  /** The sequence number the submitted transaction was built with. */
  sequence: string;
  /** Number of submission attempts performed (>= 1). */
  attempts: number;
  /** Whether a stale-sequence recovery (refresh + retry) occurred. */
  recovered: boolean;
  /** Raw successful submission result returned by the client. */
  result: unknown;
}

/**
 * Options for {@link submitWithSequenceRecovery}.
 */
export interface SubmitWithSequenceRecoveryOpts<Tx extends SequenceRecoverableTransaction = SequenceRecoverableTransaction> {
  /** Stellar client used to load accounts and submit transactions. */
  client: StellarClient;
  /** Account ID whose sequence number is being managed. */
  accountId: string;
  /**
   * Builds (and signs) a transaction for the given account sequence number.
   * Invoked once per attempt so a fresh sequence can be applied on retry.
   */
  buildTransaction: (sequence: string) => Promise<Tx> | Tx;
  /**
   * Maximum number of submission attempts, including the initial attempt.
   * Must be an integer between 1 and {@link MAX_SEQUENCE_ATTEMPTS_LIMIT}.
   * Defaults to {@link DEFAULT_MAX_SEQUENCE_ATTEMPTS}.
   */
  maxAttempts?: number;
  /**
   * Optional predicate to classify an error as a stale-sequence error.
   * Defaults to {@link isStaleSequenceError}.
   */
  isStaleSequenceError?: (error: unknown) => boolean;
}

/**
 * In-memory sequence cache keyed by account ID. Kept module-local so the
 * helper can invalidate and refresh sequences without changing the public
 * `StellarClient` surface.
 */
const sequenceCache = new Map<string, string>();

/**
 * Returns the cached sequence number for an account, if any.
 */
export function getCachedAccountSequence(accountId: string): string | undefined {
  return sequenceCache.get(accountId);
}

/**
 * Clears the cached sequence number for an account (or all accounts when no
 * account ID is provided). Used to force a reload from Horizon.
 */
export function invalidateAccountSequence(accountId?: string): void {
  if (accountId === undefined) {
    sequenceCache.clear();
    return;
  }
  sequenceCache.delete(accountId);
}

/**
 * Validates a Stellar account ID. Throws a descriptive error for invalid input.
 */
function assertValidAccountId(accountId: string): void {
  if (typeof accountId !== "string" || accountId.trim().length === 0) {
    throw new Error("Invalid accountId: must be a non-empty string");
  }
}

/**
 * Reloads the current sequence number for `accountId` from Horizon and updates
 * the sequence cache.
 *
 * Failure semantics: any error raised by Horizon (e.g. account not found or a
 * network failure) is propagated to the caller; the cache is left untouched so
 * a previously valid sequence is not lost.
 *
 * @returns The freshly loaded sequence number.
 */
export async function refreshAccountSequence(
  client: StellarClient,
  accountId: string
): Promise<string> {
  assertValidAccountId(accountId);

  const account = await client.horizon.loadAccount(accountId);
  const sequence = account.sequence;

  if (typeof sequence !== "string" || sequence.length === 0) {
    throw new Error(`Unable to refresh sequence for account ${accountId}: missing sequence`);
  }

  sequenceCache.set(accountId, sequence);
  return sequence;
}

/**
 * Determines whether an error represents a stale sequence (`tx_bad_seq`).
 * Inspects common Horizon/SDK error shapes: `result_codes.transaction`,
 * `extras.result_codes.transaction`, and the error message.
 */
export function isStaleSequenceError(error: unknown): boolean {
  if (error === null || error === undefined) {
    return false;
  }

  const STALE_CODE = "tx_bad_seq";

  if (typeof error === "string") {
    return error.includes(STALE_CODE);
  }

  if (typeof error === "object") {
    const err = error as Record<string, unknown>;

    const resultCodes = err["result_codes"] as Record<string, unknown> | undefined;
    if (resultCodes && resultCodes["transaction"] === STALE_CODE) {
      return true;
    }

    const extras = err["extras"] as Record<string, unknown> | undefined;
    const extrasResultCodes = extras?.["result_codes"] as Record<string, unknown> | undefined;
    if (extrasResultCodes && extrasResultCodes["transaction"] === STALE_CODE) {
      return true;
    }

    const message = err["message"];
    if (typeof message === "string" && message.includes(STALE_CODE)) {
      return true;
    }
  }

  return false;
}

/**
 * Builds and submits a transaction with bounded stale-sequence recovery.
 *
 * Recovery semantics:
 * 1. The current sequence is loaded (or refreshed) from Horizon.
 * 2. `buildTransaction(sequence)` is invoked and the transaction submitted.
 * 3. If submission fails with a stale-sequence error (`tx_bad_seq`), the
 *    sequence cache is invalidated, the sequence is refreshed from Horizon, and
 *    the transaction is rebuilt and resubmitted.
 * 4. Retries are bounded by `maxAttempts` (default
 *    {@link DEFAULT_MAX_SEQUENCE_ATTEMPTS}, maximum
 *    {@link MAX_SEQUENCE_ATTEMPTS_LIMIT}).
 *
 * Failure behavior:
 * - Invalid `accountId` or out-of-range `maxAttempts` throw synchronously
 *   before any network call.
 * - Non-stale errors are rethrown immediately without retrying.
 * - If all attempts fail with stale-sequence errors, the last error is thrown.
 *
 * @returns The successful submission result along with attempt metadata.
 */
export async function submitWithSequenceRecovery<Tx extends SequenceRecoverableTransaction>(
  opts: SubmitWithSequenceRecoveryOpts<Tx>
): Promise<SequenceRecoveryResult<Tx>> {
  const {
    client,
    accountId,
    buildTransaction,
    maxAttempts = DEFAULT_MAX_SEQUENCE_ATTEMPTS,
    isStaleSequenceError: stalePredicate = isStaleSequenceError,
  } = opts;

  assertValidAccountId(accountId);

  if (
    typeof maxAttempts !== "number" ||
    !Number.isInteger(maxAttempts) ||
    maxAttempts < 1 ||
    maxAttempts > MAX_SEQUENCE_ATTEMPTS_LIMIT
  ) {
    throw new Error(
      `Invalid maxAttempts: must be an integer between 1 and ${MAX_SEQUENCE_ATTEMPTS_LIMIT}`
    );
  }

  let sequence = await refreshAccountSequence(client, accountId);
  let attempts = 0;
  let recovered = false;
  let lastError: unknown;

  while (attempts < maxAttempts) {
    attempts += 1;

    const transaction = await buildTransaction(sequence);

    try {
      const result = await client.horizon.submitTransaction(transaction as never);
      return {
        transaction,
        sequence,
        attempts,
        recovered,
        result,
      };
    } catch (error) {
      lastError = error;

      if (!stalePredicate(error) || attempts >= maxAttempts) {
        throw error;
      }

      recovered = true;
      invalidateAccountSequence(accountId);
      sequence = await refreshAccountSequence(client, accountId);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Transaction submission failed after ${attempts} attempts`);
}