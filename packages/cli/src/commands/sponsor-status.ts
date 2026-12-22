import { Command } from "commander";

interface WalletExposure {
  wallet: string;
  reserved: number;
  available: number;
  exposure: number;
  currency?: string;
}

interface ExposureReport {
  wallets: WalletExposure[];
  total?: number;
  currency?: string;
}

interface SponsorStatusData {
  balance: number;
  currency?: string;
  active?: boolean;
  network?: string;
  workload?: string;
  sponsorAccount?: string;
  reconciled?: boolean;
  reconciliationStatus?: string;
  lastReconciledAt?: string;
  [key: string]: unknown;
}

function parseWallets(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const wallets = value
    .split(",")
    .map((w) => w.trim())
    .filter((w) => w.length > 0);
  return wallets.length > 0 ? wallets : undefined;
}

function parseLimit(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid --limit value: ${value}. Expected a positive integer.`);
  }
  return parsed;
}

export function createSponsorStatusCommands(
  defaultServerUrl: string,
  isJsonOutput: () => boolean,
): Command {
  const cmd = new Command("sponsor").description("Sponsor account operations");

  cmd
    .command("status")
    .description("Show sponsor balance and runway")
    .option("-s, --server <url>", "Lumen server URL", defaultServerUrl)
    .option("-n, --network <network>", "Network to select the sponsor account for")
    .option("-w, --workload <workload>", "Workload to select the sponsor account for")
    .action(async (options) => {
      const params = new URLSearchParams();
      const network = typeof options.network === "string" ? options.network.trim() : "";
      const workload = typeof options.workload === "string" ? options.workload.trim() : "";
      if (network.length > 0) params.set("network", network);
      if (workload.length > 0) params.set("workload", workload);
      const query = params.toString();
      const url = `${options.server}/sponsor/status${query ? `?${query}` : ""}`;

      const res = await fetch(url);
      if (!res.ok) process.exit(1);
      const data = (await res.json()) as SponsorStatusData;
      if (isJsonOutput()) {
        console.log(JSON.stringify(data, null, 2));
      } else {
        const row: Record<string, unknown> = {
          balance: data.balance,
          currency: data.currency ?? "XLM",
          active: data.active,
        };
        if (data.network !== undefined) row.network = data.network;
        if (data.workload !== undefined) row.workload = data.workload;
        if (data.sponsorAccount !== undefined) row.sponsorAccount = data.sponsorAccount;
        if (data.reconciled !== undefined) row.reconciled = data.reconciled;
        if (data.reconciliationStatus !== undefined) row.reconciliationStatus = data.reconciliationStatus;
        if (data.lastReconciledAt !== undefined) row.lastReconciledAt = data.lastReconciledAt;
        console.table([row]);
      }
    });

  cmd
    .command("history")
    .description("Sponsor refill and burn history")
    .option("-s, --server <url>", "Lumen server URL", defaultServerUrl)
    .action(async (options) => {
      const res = await fetch(`${options.server}/sponsor/history`);
      const data = res.ok ? await res.json() : [];
      console.log(isJsonOutput() ? JSON.stringify(data, null, 2) : JSON.stringify(data, null, 2));
    });

  cmd
    .command("exposure")
    .description("Show sponsor reserve exposure report by wallet")
    .option("-s, --server <url>", "Lumen server URL", defaultServerUrl)
    .option("-w, --wallets <wallets>", "Comma-separated list of wallet addresses to include")
    .option("-l, --limit <n>", "Maximum number of wallets to include")
    .action(async (options) => {
      let wallets: string[] | undefined;
      let limit: number | undefined;
      try {
        wallets = parseWallets(options.wallets);
        limit = parseLimit(options.limit);
      } catch (err) {
        console.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }

      const params = new URLSearchParams();
      if (wallets !== undefined) params.set("wallets", wallets.join(","));
      if (limit !== undefined) params.set("limit", String(limit));
      const query = params.toString();
      const url = `${options.server}/sponsor/reserves/exposure${query ? `?${query}` : ""}`;

      const res = await fetch(url);
      if (!res.ok) {
        console.error(`Failed to fetch sponsor exposure report (HTTP ${res.status})`);
        process.exit(1);
      }

      const data = (await res.json()) as ExposureReport;
      const rows = Array.isArray(data?.wallets) ? data.wallets : [];

      if (isJsonOutput()) {
        console.log(JSON.stringify(data, null, 2));
      } else {
        console.table(
          rows.map((row) => ({
            wallet: row.wallet,
            reserved: row.reserved,
            available: row.available,
            exposure: row.exposure,
            currency: row.currency ?? data.currency ?? "XLM",
          })),
        );
      }
    });

  return cmd;
}