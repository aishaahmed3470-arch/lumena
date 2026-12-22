import { Networks } from "@stellar/stellar-sdk";

/**
 * Supported Stellar network identifiers.
 */
export type StellarNetwork = "testnet" | "public" | "futurenet" | "local";

/**
 * Typed configuration describing a Stellar network and its endpoints.
 */
export interface NetworkConfig {
  /** Canonical network identifier. */
  network: StellarNetwork;
  /** Primary Horizon endpoint for the network. */
  horizonUrl: string;
  /**
   * Optional ordered pool of Horizon endpoints used for failover.
   * When omitted, the pool defaults to `[horizonUrl]`.
   */
  horizonUrls?: readonly string[];
  /** Soroban RPC endpoint for the network. */
  rpcUrl: string;
  /** Network passphrase used to sign transactions. */
  networkPassphrase: string;
  /**
   * Optional Stellar RPC client settings applied when talking to `rpcUrl`.
   * Defaults are applied by the RPC client when omitted.
   */
  rpc?: StellarRpcClientConfig;
}

/**
 * Settings for the Stellar RPC client.
 */
export interface StellarRpcClientConfig {
  /** Per-request timeout in milliseconds. */
  timeoutMs?: number;
  /** Maximum number of retry attempts for transient failures. */
  maxRetries?: number;
  /** Base delay in milliseconds between retries. */
  retryDelayMs?: number;
  /** Additional headers sent with every RPC request. */
  headers?: Record<string, string>;
}

/**
 * Resolve the ordered Horizon endpoint pool for a network config.
 *
 * Falls back to `[horizonUrl]` when no explicit pool is configured, and
 * de-duplicates endpoints while preserving order.
 *
 * @param config The network configuration to inspect.
 * @returns A non-empty list of Horizon endpoint URLs.
 */
export function resolveHorizonEndpoints(config: NetworkConfig): string[] {
  const candidates = config.horizonUrls && config.horizonUrls.length > 0
    ? config.horizonUrls
    : [config.horizonUrl];

  const seen = new Set<string>();
  const endpoints: string[] = [];

  for (const candidate of candidates) {
    const trimmed = candidate.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    endpoints.push(trimmed);
  }

  if (endpoints.length === 0) {
    throw new Error(`No valid Horizon endpoints configured for network: ${config.network}`);
  }

  return endpoints;
}

/**
 * Stellar Testnet configuration.
 */
export const TESTNET: NetworkConfig = {
  network: "testnet",
  horizonUrl: "https://horizon-testnet.stellar.org",
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: Networks.TESTNET,
};

/**
 * Stellar Public (mainnet) configuration.
 */
export const PUBLIC: NetworkConfig = {
  network: "public",
  horizonUrl: "https://horizon.stellar.org",
  rpcUrl: "https://soroban.stellar.org",
  networkPassphrase: Networks.PUBLIC,
};

/**
 * Stellar Futurenet configuration.
 */
export const FUTURENET: NetworkConfig = {
  network: "futurenet",
  horizonUrl: "https://horizon-futurenet.stellar.org",
  rpcUrl: "https://rpc-futurenet.stellar.org",
  networkPassphrase: Networks.FUTURENET,
};

/**
 * Local (standalone) network configuration.
 */
export const LOCAL: NetworkConfig = {
  network: "local",
  horizonUrl: "http://localhost:8000",
  rpcUrl: "http://localhost:8000/soroban/rpc",
  networkPassphrase: Networks.STANDALONE,
};

/**
 * All known network configurations keyed by identifier.
 */
export const NETWORKS: Record<StellarNetwork, NetworkConfig> = {
  testnet: TESTNET,
  public: PUBLIC,
  futurenet: FUTURENET,
  local: LOCAL,
};

/**
 * Resolve a network from a name, a passphrase, or a config object.
 *
 * @param input A network name (e.g. `"testnet"`), a network passphrase,
 *   or an existing {@link NetworkConfig}.
 * @returns The matching {@link NetworkConfig}.
 * @throws If the input cannot be resolved to a known network.
 */
export function resolveNetwork(input: StellarNetwork | string | NetworkConfig): NetworkConfig {
  if (typeof input === "object" && input !== null) {
    return input;
  }

  if (typeof input !== "string") {
    throw new Error(`Invalid network input: ${String(input)}`);
  }

  const normalized = input.trim().toLowerCase();

  // Match by network name.
  if (normalized in NETWORKS) {
    return NETWORKS[normalized as StellarNetwork];
  }

  // Match by network passphrase.
  for (const config of Object.values(NETWORKS)) {
    if (config.networkPassphrase === input) {
      return config;
    }
  }

  throw new Error(`Unknown network: ${input}`);
}

/**
 * Look up a known network configuration by its passphrase.
 *
 * @param passphrase A Stellar network passphrase.
 * @returns The matching {@link NetworkConfig}, or `undefined` when the
 *   passphrase is not a known network passphrase.
 */
export function getNetworkByPassphrase(passphrase: string): NetworkConfig | undefined {
  if (typeof passphrase !== "string") {
    return undefined;
  }

  const trimmed = passphrase.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  for (const config of Object.values(NETWORKS)) {
    if (config.networkPassphrase === trimmed) {
      return config;
    }
  }

  return undefined;
}

/**
 * Check whether a passphrase matches a known Stellar network definition.
 *
 * @param passphrase A Stellar network passphrase.
 * @returns `true` if the trimmed passphrase matches a known network,
 *   `false` otherwise (including empty or non-string input).
 */
export function isKnownNetworkPassphrase(passphrase: string): boolean {
  return getNetworkByPassphrase(passphrase) !== undefined;
}

/**
 * Validate a Stellar network passphrase, typically at server startup.
 *
 * The input is trimmed before comparison. When `network` is provided, the
 * passphrase must match that specific network's definition; otherwise it must
 * match any known network definition.
 *
 * @param passphrase The network passphrase to validate.
 * @param network Optional expected network identifier.
 * @throws {Error} If `passphrase` is not a string, is empty after trimming,
 *   is not a known network passphrase, or does not match the expected
 *   `network` when one is provided.
 */
export function validateNetworkPassphrase(passphrase: string, network?: StellarNetwork): void {
  if (typeof passphrase !== "string") {
    throw new Error(
      `Invalid network passphrase: expected a non-empty string, received ${typeof passphrase}`,
    );
  }

  const trimmed = passphrase.trim();
  if (trimmed.length === 0) {
    throw new Error("Invalid network passphrase: value must not be empty");
  }

  const matched = getNetworkByPassphrase(trimmed);
  if (!matched) {
    throw new Error(`Invalid network passphrase: "${trimmed}" does not match any known network`);
  }

  if (network !== undefined) {
    const expected = NETWORKS[network];
    if (!expected) {
      throw new Error(`Unknown network: ${String(network)}`);
    }
    if (matched.networkPassphrase !== expected.networkPassphrase) {
      throw new Error(
        `Invalid network passphrase: expected passphrase for "${network}", received passphrase for "${matched.network}"`,
      );
    }
  }
}