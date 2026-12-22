import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { Networks } from "@stellar/stellar-sdk";
import { StellarClient } from "../stellar/client.js";
import {
  TESTNET,
  PUBLIC,
  FUTURENET,
  LOCAL,
  resolveNetwork,
} from "../networks.js";

const REPO_ROOT = resolve(__dirname, "../../../..");
const NETWORKS_MODULE = resolve(__dirname, "../networks.ts");

const PASSPHRASE_LITERALS = [
  "Test SDF Network ; September 2015",
  "Public Global Stellar Network ; September 2015",
  "Test SDF Future Network ; October 2022",
  "Standalone Network ; February 2017",
];

const ENDPOINT_LITERALS = [
  "https://horizon-testnet.stellar.org",
  "https://horizon.stellar.org",
  "https://horizon-futurenet.stellar.org",
  "https://rpc-futurenet.stellar.org",
  "https://soroban-testnet.stellar.org",
];

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  ".turbo",
]);

function collectSourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      collectSourceFiles(full, acc);
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry)) {
      acc.push(full);
    }
  }
  return acc;
}

describe("core/client configuration", () => {
  it("defaults to testnet configuration", () => {
    const client = new StellarClient();
    expect(client.config.network).toBe("testnet");
    expect(client.config.horizonUrl).toContain("testnet");
  });

  it("configures mainnet network correctly", () => {
    const client = new StellarClient({ network: "mainnet" });
    expect(client.config.network).toBe("mainnet");
    expect(client.config.horizonUrl).toBe("https://horizon.stellar.org");
  });

  it("configures futurenet network correctly", () => {
    const client = new StellarClient({ network: "futurenet" });
    expect(client.config.network).toBe("futurenet");
    expect(client.config.horizonUrl).toBe(
      "https://horizon-futurenet.stellar.org",
    );
    expect(client.config.rpcUrl).toBe("https://rpc-futurenet.stellar.org");
    expect(client.config.networkPassphrase).toBe(Networks.FUTURENET);
  });

  it("does not duplicate network passphrase or endpoint literals outside networks.ts", () => {
    const files = collectSourceFiles(REPO_ROOT);
    const offenders: string[] = [];

    for (const file of files) {
      if (resolve(file) === NETWORKS_MODULE) continue;
      const content = readFileSync(file, "utf8");
      const rel = relative(REPO_ROOT, file);
      for (const literal of [...PASSPHRASE_LITERALS, ...ENDPOINT_LITERALS]) {
        if (content.includes(literal)) {
          offenders.push(`${rel}: ${literal}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it("exposes typed network constants", () => {
    expect(TESTNET.networkPassphrase).toBe(Networks.TESTNET);
    expect(PUBLIC.networkPassphrase).toBe(Networks.PUBLIC);
    expect(FUTURENET.networkPassphrase).toBe(Networks.FUTURENET);
    expect(LOCAL.networkPassphrase).toBe(Networks.STANDALONE);
    expect(TESTNET.horizonUrl).toBe("https://horizon-testnet.stellar.org");
    expect(PUBLIC.horizonUrl).toBe("https://horizon.stellar.org");
  });

  it("resolves networks by name", () => {
    expect(resolveNetwork("testnet")).toBe(TESTNET);
    expect(resolveNetwork("mainnet")).toBe(PUBLIC);
    expect(resolveNetwork("public")).toBe(PUBLIC);
    expect(resolveNetwork("futurenet")).toBe(FUTURENET);
    expect(resolveNetwork("local")).toBe(LOCAL);
  });

  it("resolves networks by passphrase", () => {
    expect(resolveNetwork(Networks.TESTNET)).toBe(TESTNET);
    expect(resolveNetwork(Networks.PUBLIC)).toBe(PUBLIC);
    expect(resolveNetwork(Networks.FUTURENET)).toBe(FUTURENET);
    expect(resolveNetwork(Networks.STANDALONE)).toBe(LOCAL);
  });

  it("exposes a batch cosign helper that processes each request", async () => {
    const client = new StellarClient();
    const requests = [
      { xdr: "AAAA", walletAddress: "GAAA" },
      { xdr: "BBBB", walletAddress: "GBBB" },
    ];

    const results = await client.cosignBatch(requests, async (req) => ({
      signedXdr: `${req.xdr}-signed`,
      approved: true,
      reason: "ok",
    }));

    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({
      signedXdr: "AAAA-signed",
      approved: true,
      reason: "ok",
    });
    expect(results[1]).toEqual({
      signedXdr: "BBBB-signed",
      approved: true,
      reason: "ok",
    });
  });

  it("returns a per-request rejection result when a batch item fails", async () => {
    const client = new StellarClient();
    const requests = [
      { xdr: "AAAA", walletAddress: "GAAA" },
      { xdr: "BBBB", walletAddress: "GBBB" },
    ];

    const results = await client.cosignBatch(requests, async (req) => {
      if (req.xdr === "BBBB") {
        throw new Error("policy rejected");
      }
      return { signedXdr: `${req.xdr}-signed`, approved: true, reason: "ok" };
    });

    expect(results).toHaveLength(2);
    expect(results[0].approved).toBe(true);
    expect(results[1]).toEqual({
      signedXdr: "",
      approved: false,
      reason: "policy rejected",
    });
  });
});

describe("core/client horizon endpoint failover", () => {
  const PRIMARY = "https://primary.example.test";
  const SECONDARY = "https://secondary.example.test";
  const TERTIARY = "https://tertiary.example.test";

  function makeClient(
    endpoints: string[],
    options: { cooldownMs?: number; now?: () => number } = {},
  ) {
    return new StellarClient({
      network: "testnet",
      horizonEndpoints: endpoints,
      horizonCooldownMs: options.cooldownMs,
      now: options.now,
    });
  }

  it("selects the first healthy endpoint by default", () => {
    const client = makeClient([PRIMARY, SECONDARY]);
    expect(client.getHealthyHorizonEndpoint()).toBe(PRIMARY);
  });

  it("fails over to the next endpoint when the primary errors", async () => {
    const client = makeClient([PRIMARY, SECONDARY]);
    const calls: string[] = [];

    const result = await client.withHorizonFailover(async (endpoint) => {
      calls.push(endpoint);
      if (endpoint === PRIMARY) {
        throw new Error("primary down");
      }
      return "ok";
    });

    expect(result).toBe("ok");
    expect(calls).toEqual([PRIMARY, SECONDARY]);
    expect(client.getHealthyHorizonEndpoint()).toBe(SECONDARY);
  });

  it("skips unhealthy endpoints until cooldown elapses, then recovers", async () => {
    let now = 1_000;
    const client = makeClient([PRIMARY, SECONDARY], {
      cooldownMs: 5_000,
      now: () => now,
    });

    await client.withHorizonFailover(async (endpoint) => {
      if (endpoint === PRIMARY) throw new Error("primary down");
      return "ok";
    });

    expect(client.getHealthyHorizonEndpoint()).toBe(SECONDARY);

    // Still within cooldown: primary remains skipped.
    now = 3_000;
    const duringCooldown: string[] = [];
    await client.withHorizonFailover(async (endpoint) => {
      duringCooldown.push(endpoint);
      return "ok";
    });
    expect(duringCooldown).toEqual([SECONDARY]);

    // After cooldown: primary is eligible again.
    now = 10_000;
    expect(client.getHealthyHorizonEndpoint()).toBe(PRIMARY);
  });

  it("throws when all endpoints fail", async () => {
    const client = makeClient([PRIMARY, SECONDARY]);
    const calls: string[] = [];

    await expect(
      client.withHorizonFailover(async (endpoint) => {
        calls.push(endpoint);
        throw new Error(`down: ${endpoint}`);
      }),
    ).rejects.toThrow();

    expect(calls).toEqual([PRIMARY, SECONDARY]);
  });

  it("rejects invalid endpoint configuration", () => {
    expect(() => makeClient([])).toThrow();
    expect(() => makeClient(["not-a-url"])).toThrow();
    expect(() => makeClient([PRIMARY, PRIMARY])).toThrow();
    expect(() =>
      makeClient([PRIMARY], { cooldownMs: -1 }),
    ).toThrow();
  });

  it("handles a single endpoint boundary case", async () => {
    const client = makeClient([PRIMARY]);
    const result = await client.withHorizonFailover(async () => "ok");
    expect(result).toBe("ok");
    expect(client.getHealthyHorizonEndpoint()).toBe(PRIMARY);
  });

  it("supports three endpoints and rotates past multiple failures", async () => {
    const client = makeClient([PRIMARY, SECONDARY, TERTIARY]);
    const calls: string[] = [];

    const result = await client.withHorizonFailover(async (endpoint) => {
      calls.push(endpoint);
      if (endpoint !== TERTIARY) throw new Error("down");
      return "ok";
    });

    expect(result).toBe("ok");
    expect(calls).toEqual([PRIMARY, SECONDARY, TERTIARY]);
    expect(client.getHealthyHorizonEndpoint()).toBe(TERTIARY);
  });
});
