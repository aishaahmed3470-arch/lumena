/**
 * Shared retry/backoff utilities with exponential backoff, jitter and
 * AbortSignal support.
 */

export interface RetryOptions {
  /** Maximum number of attempts (including the first). Defaults to 3. */
  maxAttempts?: number;
  /** Base delay in milliseconds. Defaults to 100. */
  baseDelay?: number;
  /** Maximum delay in milliseconds. Defaults to 30_000. */
  maxDelay?: number;
  /** Jitter factor in [0, 1]. Defaults to 0.2 (±20%). */
  jitter?: number;
  /** Optional AbortSignal to cancel retries and delays. */
  signal?: AbortSignal;
  /**
   * Predicate deciding whether an error is retryable.
   * Defaults to retrying all errors except AbortError.
   */
  shouldRetry?: (error: unknown, attempt: number) => boolean;
  /** Called before each retry delay. */
  onRetry?: (error: unknown, attempt: number, delay: number) => void;
}

export interface BackoffOptions {
  /** Base delay in milliseconds. Defaults to 100. */
  baseDelay?: number;
  /** Maximum delay in milliseconds. Defaults to 30_000. */
  maxDelay?: number;
  /** Jitter factor in [0, 1]. Defaults to 0.2. */
  jitter?: number;
}

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BASE_DELAY = 100;
const DEFAULT_MAX_DELAY = 30_000;
const DEFAULT_JITTER = 0.2;

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

const TRANSIENT_STELLAR_CODES = new Set<string>([
  'tx_too_late',
  'tx_insufficient_fee',
  'tx_bad_seq',
  'timeout',
  'timeout_error',
  'rate_limit_exceeded',
  'too_many_requests',
  'service_unavailable',
  'internal_error',
  'bad_gateway',
  'gateway_timeout',
]);

const NON_RETRYABLE_STELLAR_CODES = new Set<string>([
  'tx_bad_seq',
  'tx_bad_auth',
  'tx_bad_auth_extra',
  'tx_no_source_account',
  'tx_insufficient_balance',
  'tx_malformed',
  'tx_failed',
  'invalid_request',
  'validation_error',
  'bad_request',
  'unauthorized',
  'forbidden',
  'not_found',
]);

const TRANSIENT_ERROR_NAMES = new Set<string>([
  'TimeoutError',
  'NetworkError',
  'FetchError',
  'AbortError',
]);

const TRANSIENT_ERROR_CODES = new Set<string>([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

function readStringField(error: unknown, keys: readonly string[]): string | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const record = error as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) {
      return value;
    }
  }
  return undefined;
}

function readStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const record = error as Record<string, unknown>;
  const candidates = [record.status, record.statusCode, record.httpStatus];
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return candidate;
    }
  }
  const response = record.response;
  if (typeof response === 'object' && response !== null) {
    const status = (response as Record<string, unknown>).status;
    if (typeof status === 'number' && Number.isFinite(status)) {
      return status;
    }
  }
  return undefined;
}

/**
 * Determines whether an error represents a transient Stellar/Horizon/Soroban
 * failure that is safe to retry with bounded exponential backoff.
 *
 * Retryable:
 * - HTTP 429 (rate limited) and 5xx (server) responses.
 * - Network/transport errors (timeouts, connection resets, DNS failures).
 * - Retryable transaction result codes such as `tx_too_late` and
 *   `tx_insufficient_fee`.
 *
 * Non-retryable:
 * - Validation and authentication errors (4xx other than 429).
 * - Deterministic transaction failures such as `tx_bad_seq`, `tx_bad_auth`,
 *   `tx_insufficient_balance`, and malformed requests.
 * - Abort errors, which must propagate immediately.
 */
export function isTransientStellarError(error: unknown): boolean {
  if (error === undefined || error === null) {
    return false;
  }

  if (isAbortError(error)) {
    return false;
  }

  const code = readStringField(error, ['code', 'resultCode', 'result_code', 'errorCode']);
  if (code !== undefined) {
    const normalized = code.toLowerCase();
    if (NON_RETRYABLE_STELLAR_CODES.has(normalized)) {
      return false;
    }
    if (TRANSIENT_STELLAR_CODES.has(normalized) || TRANSIENT_ERROR_CODES.has(code)) {
      return true;
    }
  }

  const name = readStringField(error, ['name']);
  if (name !== undefined && TRANSIENT_ERROR_NAMES.has(name)) {
    return true;
  }

  const status = readStatus(error);
  if (status !== undefined) {
    if (status === 429 || (status >= 500 && status <= 599)) {
      return true;
    }
    if (status >= 400 && status <= 499) {
      return false;
    }
  }

  const message = readStringField(error, ['message']);
  if (message !== undefined) {
    const lower = message.toLowerCase();
    if (
      lower.includes('timeout') ||
      lower.includes('timed out') ||
      lower.includes('network') ||
      lower.includes('econnreset') ||
      lower.includes('socket hang up') ||
      lower.includes('rate limit') ||
      lower.includes('too many requests') ||
      lower.includes('service unavailable') ||
      lower.includes('bad gateway') ||
      lower.includes('gateway timeout')
    ) {
      return true;
    }
  }

  return false;
}

export interface StellarRetryOptions extends RetryOptions {
  /** Maximum number of attempts (including the first). Defaults to 4. */
  maxAttempts?: number;
  /** Base delay in milliseconds. Defaults to 250. */
  baseDelay?: number;
  /** Maximum delay in milliseconds. Defaults to 10_000. */
  maxDelay?: number;
  /** Jitter factor in [0, 1]. Defaults to 0.2. */
  jitter?: number;
}

const STELLAR_DEFAULT_MAX_ATTEMPTS = 4;
const STELLAR_DEFAULT_BASE_DELAY = 250;
const STELLAR_DEFAULT_MAX_DELAY = 10_000;

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer, received ${String(value)}`);
  }
}

function assertNonNegativeNumber(value: number, name: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative finite number, received ${String(value)}`);
  }
}

/**
 * Executes `fn` with bounded exponential backoff retries tailored to transient
 * Stellar/Horizon/Soroban errors.
 *
 * Behavior:
 * - Only errors accepted by {@link isTransientStellarError} are retried;
 *   non-transient errors (validation, auth, `tx_bad_seq`, etc.) are rethrown
 *   immediately on the first failure.
 * - Delays grow exponentially from `baseDelay`, are clamped to `maxDelay`, and
 *   receive ±`jitter` randomization.
 * - Aborting `options.signal` cancels pending delays and rejects with an
 *   AbortError.
 * - When all attempts are exhausted, the last error is rethrown.
 *
 * Invalid configuration (non-positive-integer `maxAttempts`, negative delays,
 * `maxDelay < baseDelay`, or `jitter` outside [0, 1]) throws a `RangeError`
 * before any attempt is made.
 */
export async function retryStellar<T>(
  fn: (attempt: number, signal?: AbortSignal) => Promise<T> | T,
  options: StellarRetryOptions = {}
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? STELLAR_DEFAULT_MAX_ATTEMPTS;
  const baseDelay = options.baseDelay ?? STELLAR_DEFAULT_BASE_DELAY;
  const maxDelay = options.maxDelay ?? STELLAR_DEFAULT_MAX_DELAY;
  const jitter = options.jitter ?? DEFAULT_JITTER;

  assertPositiveInteger(maxAttempts, 'maxAttempts');
  assertNonNegativeNumber(baseDelay, 'baseDelay');
  assertNonNegativeNumber(maxDelay, 'maxDelay');
  assertNonNegativeNumber(jitter, 'jitter');

  if (jitter > 1) {
    throw new RangeError(`jitter must be between 0 and 1, received ${String(jitter)}`);
  }
  if (maxDelay < baseDelay) {
    throw new RangeError(
      `maxDelay (${String(maxDelay)}) must be greater than or equal to baseDelay (${String(baseDelay)})`
    );
  }

  return retry(fn, {
    ...options,
    maxAttempts,
    baseDelay,
    maxDelay,
    jitter,
    shouldRetry: (error, attempt) =>
      isTransientStellarError(error) &&
      (options.shouldRetry ? options.shouldRetry(error, attempt) : true),
  });
}

function createAbortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error) {
    return reason;
  }
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError(signal);
  }
}

/**
 * Computes the backoff delay for a given attempt (0-based) using
 * exponential backoff with optional jitter, clamped to `maxDelay`.
 */
export function backoffDelay(attempt: number, options: BackoffOptions = {}): number {
  const baseDelay = options.baseDelay ?? DEFAULT_BASE_DELAY;
  const maxDelay = options.maxDelay ?? DEFAULT_MAX_DELAY;
  const jitter = options.jitter ?? DEFAULT_JITTER;

  const exponential = baseDelay * Math.pow(2, Math.max(0, attempt));
  const clamped = Math.min(exponential, maxDelay);

  if (jitter <= 0) {
    return Math.round(clamped);
  }

  const factor = 1 + (Math.random() * 2 - 1) * Math.min(jitter, 1);
  return Math.round(Math.min(Math.max(clamped * factor, 0), maxDelay));
}

/**
 * Returns a promise that resolves after `ms` milliseconds, rejecting with an
 * AbortError if the provided signal is aborted first.
 */
export function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError(signal));
      return;
    }

    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    const onAbort = () => {
      cleanup();
      reject(createAbortError(signal));
    };

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Executes `fn` with retries using exponential backoff and jitter.
 * Aborts immediately when the provided signal is aborted.
 */
export async function retry<T>(
  fn: (attempt: number, signal?: AbortSignal) => Promise<T> | T,
  options: RetryOptions = {}
): Promise<T> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const { signal } = options;
  const shouldRetry =
    options.shouldRetry ?? ((error: unknown) => !isAbortError(error));

  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    throwIfAborted(signal);

    try {
      return await fn(attempt, signal);
    } catch (error) {
      lastError = error;

      if (signal?.aborted || isAbortError(error)) {
        throw error;
      }

      const isLastAttempt = attempt >= maxAttempts - 1;
      if (isLastAttempt || !shouldRetry(error, attempt)) {
        throw error;
      }

      const wait = backoffDelay(attempt, {
        baseDelay: options.baseDelay,
        maxDelay: options.maxDelay,
        jitter: options.jitter,
      });

      options.onRetry?.(error, attempt + 1, wait);

      await delay(wait, signal);
    }
  }

  throw lastError;
}
/** Alias of {@link delay}. */
export const sleep = delay;

/** Alias of {@link retry}. */
export const withRetry = retry;
