/**
 * WebSocket streaming event client for Stellar Horizon and Soroban RPC.
 *
 * Provides long-lived subscriptions to:
 *  - Horizon payment operations
 *  - Horizon account updates
 *  - Soroban RPC contract events
 *
 * The client automatically reconnects on disconnect using the shared
 * exponential backoff with jitter utilities, and re-issues every active
 * subscription, replaying the last cursor per topic so no events are dropped.
 */

interface BackoffOptions {
  initialDelayMs: number;
  maxDelayMs: number;
  factor: number;
  jitterRatio: number;
}

function computeBackoffDelay(attempt: number, opts: BackoffOptions): number {
  const base = Math.min(
    opts.initialDelayMs * Math.pow(opts.factor, Math.max(0, attempt)),
    opts.maxDelayMs,
  );
  const jitter = Math.min(Math.max(opts.jitterRatio, 0), 1);
  if (jitter === 0) {
    return Math.round(base);
  }
  const factor = 1 + (Math.random() * 2 - 1) * jitter;
  return Math.round(Math.min(Math.max(base * factor, 0), opts.maxDelayMs));
}

export type StreamTopic = 'payments' | 'account' | 'contract' | 'transaction';

export type ConnectionState =
  | 'idle'
  | 'connecting'
  | 'open'
  | 'reconnecting'
  | 'closed';

export interface PaymentEvent {
  id: string;
  pagingToken: string;
  type: 'payment';
  account: string;
  from?: string;
  to?: string;
  amount?: string;
  asset?: string;
  raw: unknown;
}

export interface AccountEvent {
  id: string;
  pagingToken: string;
  type: 'account';
  account: string;
  raw: unknown;
}

export interface ContractEvent {
  id: string;
  pagingToken: string;
  type: 'contract';
  contractId: string;
  topic?: string[];
  value?: unknown;
  raw: unknown;
}

export type TransactionEventStatus = 'pending' | 'success' | 'failed';

export interface TransactionEvent {
  id: string;
  pagingToken: string;
  type: 'transaction';
  hash: string;
  status: TransactionEventStatus;
  ledger?: number;
  resultCode?: string;
  raw: unknown;
}

export type StreamEvent =
  | PaymentEvent
  | AccountEvent
  | ContractEvent
  | TransactionEvent;

export interface SubscriptionParams {
  /** Horizon account for payments/account topics. */
  account?: string;
  /** Soroban contract id for contract topic. */
  contractId?: string;
  /** Optional topic filter for Soroban contract events. */
  topics?: string[];
  /** Optional starting cursor. */
  cursor?: string;
  /** Transaction hash for the transaction topic. */
  transactionHash?: string;
}

export interface Subscription {
  id: string;
  topic: StreamTopic;
  params: SubscriptionParams;
  cursor?: string;
  active: boolean;
}

export interface StreamClientOptions {
  /** Horizon base URL, e.g. https://horizon-testnet.stellar.org */
  horizonUrl?: string;
  /** Soroban RPC base URL, e.g. https://soroban-testnet.stellar.org */
  sorobanUrl?: string;
  /** Initial reconnect delay in ms. Default 1000. */
  initialBackoffMs?: number;
  /** Maximum reconnect delay in ms. Default 30000. */
  maxBackoffMs?: number;
  /** Backoff multiplier. Default 2. */
  backoffFactor?: number;
  /** Jitter ratio (0..1) applied to each delay. Default 0.2. */
  jitterRatio?: number;
  /** WebSocket factory, injectable for testing. */
  webSocketFactory?: (url: string) => WebSocketLike;
  /** Timer functions, injectable for testing. */
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
  /** Optional abort signal to cancel reconnects and close the client. */
  signal?: AbortSignal;
}

export interface WebSocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
}

export interface StreamClientEvents {
  event: (event: StreamEvent, subscription: Subscription) => void;
  state: (state: ConnectionState) => void;
  error: (error: Error) => void;
}

type EventName = keyof StreamClientEvents;

const WS_OPEN = 1;

let subscriptionCounter = 0;

function nextSubscriptionId(): string {
  subscriptionCounter += 1;
  return `sub_${subscriptionCounter}_${Date.now().toString(36)}`;
}

function toWebSocketUrl(baseUrl: string, path: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  if (trimmed.startsWith('https://')) {
    return `wss://${trimmed.slice('https://'.length)}${path}`;
  }
  if (trimmed.startsWith('http://')) {
    return `ws://${trimmed.slice('http://'.length)}${path}`;
  }
  if (trimmed.startsWith('wss://') || trimmed.startsWith('ws://')) {
    return `${trimmed}${path}`;
  }
  return `wss://${trimmed}${path}`;
}

function defaultWebSocketFactory(url: string): WebSocketLike {
  const Ctor: any =
    (typeof globalThis !== 'undefined' && (globalThis as any).WebSocket) ||
    undefined;
  if (!Ctor) {
    throw new Error('No WebSocket implementation available');
  }
  return new Ctor(url) as WebSocketLike;
}

export class StreamClient {
  private readonly horizonUrl: string;
  private readonly sorobanUrl: string;
  private readonly initialBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly backoffFactor: number;
  private readonly jitterRatio: number;
  private readonly webSocketFactory: (url: string) => WebSocketLike;
  private readonly setTimeoutFn: (fn: () => void, ms: number) => unknown;
  private readonly clearTimeoutFn: (handle: unknown) => void;
  private readonly backoffOptions: BackoffOptions;
  private readonly signal?: AbortSignal;
  private readonly onAbort = (): void => {
    this.close();
  };

  private subscriptions = new Map<string, Subscription>();
  private sockets = new Map<string, WebSocketLike>();
  private listeners: { [K in EventName]: Set<StreamClientEvents[K]> } = {
    event: new Set(),
    state: new Set(),
    error: new Set(),
  };

  private state: ConnectionState = 'idle';
  private reconnectAttempts = 0;
  private reconnectTimer: unknown = null;
  private closed = false;

  constructor(options: StreamClientOptions = {}) {
    this.horizonUrl = options.horizonUrl ?? 'https://horizon.stellar.org';
    this.sorobanUrl = options.sorobanUrl ?? 'https://soroban-testnet.stellar.org';
    this.initialBackoffMs = options.initialBackoffMs ?? 1000;
    this.maxBackoffMs = options.maxBackoffMs ?? 30000;
    this.backoffFactor = options.backoffFactor ?? 2;
    this.jitterRatio = options.jitterRatio ?? 0.2;
    this.webSocketFactory = options.webSocketFactory ?? defaultWebSocketFactory;
    this.setTimeoutFn =
      options.setTimeoutFn ??
      ((fn, ms) => setTimeout(fn, ms) as unknown);
    this.clearTimeoutFn =
      options.clearTimeoutFn ??
      ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.backoffOptions = {
      initialDelayMs: this.initialBackoffMs,
      maxDelayMs: this.maxBackoffMs,
      factor: this.backoffFactor,
      jitterRatio: this.jitterRatio,
    };
    this.signal = options.signal;
    if (this.signal) {
      if (this.signal.aborted) {
        this.closed = true;
      } else {
        this.signal.addEventListener('abort', this.onAbort);
      }
    }
  }

  /** Current connection state. */
  getState(): ConnectionState {
    return this.state;
  }

  /** Snapshot of active subscriptions. */
  getSubscriptions(): Subscription[] {
    return Array.from(this.subscriptions.values()).map((s) => ({ ...s }));
  }

  on<K extends EventName>(event: K, listener: StreamClientEvents[K]): () => void {
    this.listeners[event].add(listener);
    return () => {
      this.listeners[event].delete(listener);
    };
  }

  off<K extends EventName>(event: K, listener: StreamClientEvents[K]): void {
    this.listeners[event].delete(listener);
  }

  /**
   * Subscribe to a stream topic. Returns the subscription id.
   */
  subscribe(topic: StreamTopic, params: SubscriptionParams = {}): string {
    if (this.closed || this.signal?.aborted) {
      throw new Error('StreamClient is closed');
    }
    const id = nextSubscriptionId();
    const subscription: Subscription = {
      id,
      topic,
      params: { ...params },
      cursor: params.cursor,
      active: true,
    };
    this.subscriptions.set(id, subscription);
    this.openSubscription(subscription);
    return id;
  }

  /** Unsubscribe and close the underlying socket for a subscription. */
  unsubscribe(id: string): boolean {
    const subscription = this.subscriptions.get(id);
    if (!subscription) {
      return false;
    }
    subscription.active = false;
    this.subscriptions.delete(id);
    const socket = this.sockets.get(id);
    if (socket) {
      this.sockets.delete(id);
      try {
        socket.close(1000, 'unsubscribe');
      } catch {
        /* ignore */
      }
    }
    return true;
  }

  /** Close all subscriptions and stop reconnecting. */
  close(): void {
    if (this.signal) {
      this.signal.removeEventListener('abort', this.onAbort);
    }
    this.closed = true;
    if (this.reconnectTimer !== null) {
      this.clearTimeoutFn(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    for (const [id, socket] of this.sockets) {
      this.sockets.delete(id);
      try {
        socket.close(1000, 'client close');
      } catch {
        /* ignore */
      }
    }
    for (const subscription of this.subscriptions.values()) {
      subscription.active = false;
    }
    this.subscriptions.clear();
    this.setState('closed');
  }

  // ---------------------------------------------------------------------------
  // Internal
  // ---------------------------------------------------------------------------

  private setState(state: ConnectionState): void {
    if (this.state === state) {
      return;
    }
    this.state = state;
    for (const listener of this.listeners.state) {
      try {
        listener(state);
      } catch (err) {
        this.emitError(err);
      }
    }
  }

  private emitError(err: unknown): void {
    const error = err instanceof Error ? err : new Error(String(err));
    for (const listener of this.listeners.error) {
      try {
        listener(error);
      } catch {
        /* swallow listener errors */
      }
    }
  }

  private emitEvent(event: StreamEvent, subscription: Subscription): void {
    for (const listener of this.listeners.event) {
      try {
        listener(event, subscription);
      } catch (err) {
        this.emitError(err);
      }
    }
  }

  private buildUrl(subscription: Subscription): string {
    const { topic, params, cursor } = subscription;
    if (topic === 'contract') {
      return toWebSocketUrl(this.sorobanUrl, '/events');
    }
    if (topic === 'transaction') {
      const hash = params.transactionHash ?? '';
      const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
      return toWebSocketUrl(
        this.horizonUrl,
        `/transactions/${encodeURIComponent(hash)}${query}`,
      );
    }
    if (topic === 'account') {
      const account = params.account ?? '';
      const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
      return toWebSocketUrl(
        this.horizonUrl,
        `/accounts/${encodeURIComponent(account)}${query}`,
      );
    }
    // payments
    const account = params.account ?? '';
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return toWebSocketUrl(
      this.horizonUrl,
      `/accounts/${encodeURIComponent(account)}/payments${query}`,
    );
  }

  private buildSubscribeMessage(subscription: Subscription): string {
    const { topic, params, cursor } = subscription;
    if (topic === 'contract') {
      return JSON.stringify({
        jsonrpc: '2.0',
        id: subscription.id,
        method: 'subscribe',
        params: {
          contractId: params.contractId,
          topics: params.topics,
          cursor,
        },
      });
    }
    if (topic === 'transaction') {
      return JSON.stringify({
        type: 'subscribe',
        topic,
        transactionHash: params.transactionHash,
        cursor,
      });
    }
    return JSON.stringify({
      type: 'subscribe',
      topic,
      account: params.account,
      cursor,
    });
  }

  private openSubscription(subscription: Subscription): void {
    if (this.closed || this.signal?.aborted || !subscription.active) {
      return;
    }
    let socket: WebSocketLike;
    try {
      socket = this.webSocketFactory(this.buildUrl(subscription));
    } catch (err) {
      this.emitError(err);
      this.scheduleReconnect();
      return;
    }

    this.sockets.set(subscription.id, socket);
    if (this.state !== 'open') {
      this.setState(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');
    }

    socket.onopen = () => {
      if (this.closed || this.signal?.aborted || !subscription.active) {
        return;
      }
      try {
        socket.send(this.buildSubscribeMessage(subscription));
      } catch (err) {
        this.emitError(err);
      }
      this.reconnectAttempts = 0;
      this.setState('open');
    };

    socket.onmessage = (ev: { data: unknown }) => {
      this.handleMessage(subscription, ev.data);
    };

    socket.onerror = (ev: unknown) => {
      this.emitError(ev instanceof Error ? ev : new Error('WebSocket error'));
    };

    socket.onclose = () => {
      this.sockets.delete(subscription.id);
      if (this.closed || this.signal?.aborted || !subscription.active) {
        return;
      }
      this.scheduleReconnect();
    };
  }

  private handleMessage(subscription: Subscription, data: unknown): void {
    if (typeof data !== 'string') {
      return;
    }
    let parsed: any;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    const event = this.normalizeEvent(subscription, parsed);
    if (!event) {
      return;
    }
    if (event.pagingToken) {
      subscription.cursor = event.pagingToken;
    }
    this.emitEvent(event, subscription);
  }

  private normalizeEvent(
    subscription: Subscription,
    parsed: any,
  ): StreamEvent | null {
    const pagingToken: string =
      parsed?.paging_token ?? parsed?.pagingToken ?? parsed?.cursor ?? '';
    const id: string = parsed?.id ?? pagingToken;

    if (subscription.topic === 'contract') {
      return {
        id,
        pagingToken,
        type: 'contract',
        contractId:
          parsed?.contractId ?? subscription.params.contractId ?? '',
        topic: parsed?.topic ?? parsed?.topics,
        value: parsed?.value,
        raw: parsed,
      };
    }

    if (subscription.topic === 'transaction') {
      const rawStatus: unknown =
        parsed?.status ?? parsed?.state ?? parsed?.result?.status;
      let status: TransactionEventStatus = 'pending';
      if (rawStatus === 'success' || rawStatus === 'confirmed') {
        status = 'success';
      } else if (
        rawStatus === 'failed' ||
        rawStatus === 'error' ||
        rawStatus === 'rejected'
      ) {
        status = 'failed';
      }
      const ledgerRaw = parsed?.ledger ?? parsed?.ledger_attr ?? parsed?.ledgerAttr;
      const ledger =
        typeof ledgerRaw === 'number'
          ? ledgerRaw
          : typeof ledgerRaw === 'string' && ledgerRaw.trim() !== ''
            ? Number(ledgerRaw)
            : undefined;
      return {
        id,
        pagingToken,
        type: 'transaction',
        hash:
          parsed?.hash ??
          parsed?.transaction_hash ??
          parsed?.transactionHash ??
          subscription.params.transactionHash ??
          '',
        status,
        ledger: Number.isFinite(ledger) ? ledger : undefined,
        resultCode:
          parsed?.result_code ??
          parsed?.resultCode ??
          parsed?.result?.code ??
          undefined,
        raw: parsed,
      };
    }

    if (subscription.topic === 'account') {
      return {
        id,
        pagingToken,
        type: 'account',
        account: parsed?.account ?? subscription.params.account ?? '',
        raw: parsed,
      };
    }

    return {
      id,
      pagingToken,
      type: 'payment',
      account: parsed?.account ?? subscription.params.account ?? '',
      from: parsed?.from,
      to: parsed?.to,
      amount: parsed?.amount,
      asset: parsed?.asset,
      raw: parsed,
    };
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer !== null) {
      return;
    }
    if (this.signal?.aborted) {
      this.close();
      return;
    }
    if (this.subscriptions.size === 0) {
      this.setState('idle');
      return;
    }
    this.setState('reconnecting');

    const delay = computeBackoffDelay(this.reconnectAttempts, this.backoffOptions);
    this.reconnectAttempts += 1;

    this.reconnectTimer = this.setTimeoutFn(() => {
      this.reconnectTimer = null;
      if (this.closed || this.signal?.aborted) {
        return;
      }
      this.reconnectAll();
    }, delay);
  }

  private reconnectAll(): void {
    if (this.closed || this.signal?.aborted) {
      return;
    }
    for (const subscription of this.subscriptions.values()) {
      if (!subscription.active) {
        continue;
      }
      if (this.sockets.has(subscription.id)) {
        continue;
      }
      // Re-issue the subscription, replaying the last cursor.
      this.openSubscription(subscription);
    }
  }

  /**
   * Track a submitted transaction from pending to its final state.
   *
   * Subscribes to the `transaction` topic for the given hash and resolves with
   * the first terminal event (`success` or `failed`). Pending events are
   * forwarded to the `event` listeners as they arrive. Rejects on timeout,
   * abort, or client close. The subscription is always cleaned up.
   */
  trackTransaction(
    transactionHash: string,
    options: { timeoutMs?: number } = {},
  ): Promise<TransactionEvent> {
    if (!transactionHash || typeof transactionHash !== 'string') {
      return Promise.reject(new Error('transactionHash is required'));
    }
    if (this.closed || this.signal?.aborted) {
      return Promise.reject(new Error('StreamClient is closed'));
    }

    return new Promise<TransactionEvent>((resolve, reject) => {
      let settled = false;
      let subscriptionId: string | null = null;
      let timeoutHandle: unknown = null;
      let offEvent: (() => void) | null = null;
      let offError: (() => void) | null = null;
      let offState: (() => void) | null = null;

      const cleanup = (): void => {
        if (timeoutHandle !== null) {
          this.clearTimeoutFn(timeoutHandle);
          timeoutHandle = null;
        }
        if (offEvent) {
          offEvent();
          offEvent = null;
        }
        if (offError) {
          offError();
          offError = null;
        }
        if (offState) {
          offState();
          offState = null;
        }
        if (subscriptionId !== null) {
          this.unsubscribe(subscriptionId);
          subscriptionId = null;
        }
      };

      const finish = (event: TransactionEvent): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(event);
      };

      const fail = (err: unknown): void => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      offEvent = this.on('event', (event, subscription) => {
        if (subscription.id !== subscriptionId) {
          return;
        }
        if (event.type !== 'transaction') {
          return;
        }
        if (event.status === 'success' || event.status === 'failed') {
          finish(event);
        }
      });

      offError = this.on('error', (err) => {
        fail(err);
      });

      offState = this.on('state', (state) => {
        if (state === 'closed') {
          fail(new Error('StreamClient closed while tracking transaction'));
        }
      });

      const timeoutMs = options.timeoutMs;
      if (typeof timeoutMs === 'number' && timeoutMs > 0) {
        timeoutHandle = this.setTimeoutFn(() => {
          fail(
            new Error(
              `Timed out tracking transaction ${transactionHash} after ${timeoutMs}ms`,
            ),
          );
        }, timeoutMs);
      }

      try {
        subscriptionId = this.subscribe('transaction', { transactionHash });
      } catch (err) {
        fail(err);
      }
    });
  }

}

export default StreamClient;
