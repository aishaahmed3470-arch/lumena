import { describe, it, expect, vi } from "vitest";
import { SponsorMonitorService } from "../fee-sponsor/monitor.js";
import type { StellarClient } from "@lumen/core";

describe("SponsorMonitorService Unit Tests", () => {
  it("detects low balance and triggers alerts", async () => {
    const mockClient = {
      horizon: {
        loadAccount: vi.fn().mockResolvedValue({
          balances: [{ asset_type: "native", balance: "25.0000000" }],
        }),
      },
    } as unknown as StellarClient;

    let onLowBalanceCalled = false;
    let reportedBalance = 0;

    const monitor = new SponsorMonitorService({
      client: mockClient,
      sponsorPublicKey: "GSPONSORPUBLICKEYEXAMPLE1234567890",
      minBalanceXlm: 50,
      pollIntervalMs: 1000,
      onLowBalance: (bal) => {
        onLowBalanceCalled = true;
        reportedBalance = bal;
      },
    });

    const result = await monitor.checkBalance();

    expect(result.isLow).toBe(true);
    expect(result.balance).toBe(25);
    expect(onLowBalanceCalled).toBe(true);
    expect(reportedBalance).toBe(25);
  });

  it("approves balance above threshold", async () => {
    const mockClient = {
      horizon: {
        loadAccount: vi.fn().mockResolvedValue({
          balances: [{ asset_type: "native", balance: "150.0000000" }],
        }),
      },
    } as unknown as StellarClient;

    const monitor = new SponsorMonitorService({
      client: mockClient,
      sponsorPublicKey: "GSPONSORPUBLICKEYEXAMPLE1234567890",
      minBalanceXlm: 50,
    });

    const result = await monitor.checkBalance();

    expect(result.isLow).toBe(false);
    expect(result.balance).toBe(150);
  });

  it("starts and stops polling interval cleanly", () => {
    const mockClient = {
      horizon: {
        loadAccount: vi.fn().mockResolvedValue({
          balances: [{ asset_type: "native", balance: "100.0000000" }],
        }),
      },
    } as unknown as StellarClient;

    const monitor = new SponsorMonitorService({
      client: mockClient,
      sponsorPublicKey: "GSPONSORPUBLICKEYEXAMPLE1234567890",
      pollIntervalMs: 100,
    });

    expect(monitor.isRunning).toBe(false);
    monitor.start();
    expect(monitor.isRunning).toBe(true);
    monitor.stop();
    expect(monitor.isRunning).toBe(false);
  });

  describe("multiple sponsor accounts", () => {
    const accounts = [
      { publicKey: "GSPONSORONE0000000000000000000000000000000000000000000", weight: 3 },
      { publicKey: "GSPONSORTWO0000000000000000000000000000000000000000000", weight: 1 },
    ];

    function makeClient(balances: Record<string, string>) {
      return {
        horizon: {
          loadAccount: vi.fn().mockImplementation((publicKey: string) =>
            Promise.resolve({
              balances: [{ asset_type: "native", balance: balances[publicKey] }],
            }),
          ),
        },
      } as unknown as StellarClient;
    }

    it("checks the balance of each sponsor account independently", async () => {
      const client = makeClient({
        [accounts[0].publicKey]: "150.0000000",
        [accounts[1].publicKey]: "25.0000000",
      });

      const monitor = new SponsorMonitorService({
        client,
        sponsorAccounts: accounts,
        minBalanceXlm: 50,
      });

      const results = await monitor.checkAllBalances();

      expect(results).toHaveLength(2);
      expect(results[0]).toMatchObject({ publicKey: accounts[0].publicKey, balance: 150, isLow: false });
      expect(results[1]).toMatchObject({ publicKey: accounts[1].publicKey, balance: 25, isLow: true });
      expect(client.horizon.loadAccount).toHaveBeenCalledTimes(2);
      expect(client.horizon.loadAccount).toHaveBeenCalledWith(accounts[0].publicKey);
      expect(client.horizon.loadAccount).toHaveBeenCalledWith(accounts[1].publicKey);
    });

    it("triggers a low-balance alert for each account below the threshold", async () => {
      const client = makeClient({
        [accounts[0].publicKey]: "10.0000000",
        [accounts[1].publicKey]: "20.0000000",
      });

      const alerts: Array<{ publicKey: string; balance: number }> = [];

      const monitor = new SponsorMonitorService({
        client,
        sponsorAccounts: accounts,
        minBalanceXlm: 50,
        onLowBalance: (balance, publicKey) => {
          alerts.push({ publicKey, balance });
        },
      });

      await monitor.checkAllBalances();

      expect(alerts).toHaveLength(2);
      expect(alerts).toEqual(
        expect.arrayContaining([
          { publicKey: accounts[0].publicKey, balance: 10 },
          { publicKey: accounts[1].publicKey, balance: 20 },
        ]),
      );
    });

    it("does not alert for accounts above the threshold", async () => {
      const client = makeClient({
        [accounts[0].publicKey]: "150.0000000",
        [accounts[1].publicKey]: "75.0000000",
      });

      const onLowBalance = vi.fn();

      const monitor = new SponsorMonitorService({
        client,
        sponsorAccounts: accounts,
        minBalanceXlm: 50,
        onLowBalance,
      });

      await monitor.checkAllBalances();

      expect(onLowBalance).not.toHaveBeenCalled();
    });

    it("still monitors draining accounts but reports them as draining", async () => {
      const client = makeClient({
        [accounts[0].publicKey]: "150.0000000",
        [accounts[1].publicKey]: "25.0000000",
      });

      const monitor = new SponsorMonitorService({
        client,
        sponsorAccounts: [
          { ...accounts[0], draining: true },
          { ...accounts[1], draining: false },
        ],
        minBalanceXlm: 50,
      });

      const results = await monitor.checkAllBalances();

      expect(client.horizon.loadAccount).toHaveBeenCalledWith(accounts[0].publicKey);
      expect(client.horizon.loadAccount).toHaveBeenCalledWith(accounts[1].publicKey);

      expect(results[0]).toMatchObject({
        publicKey: accounts[0].publicKey,
        balance: 150,
        isLow: false,
        draining: true,
      });
      expect(results[1]).toMatchObject({
        publicKey: accounts[1].publicKey,
        balance: 25,
        isLow: true,
        draining: false,
      });
    });

    it("reports draining accounts in the low-balance alert payload", async () => {
      const client = makeClient({
        [accounts[0].publicKey]: "5.0000000",
        [accounts[1].publicKey]: "100.0000000",
      });

      const alerts: Array<{ publicKey: string; balance: number; draining: boolean }> = [];

      const monitor = new SponsorMonitorService({
        client,
        sponsorAccounts: [
          { ...accounts[0], draining: true },
          { ...accounts[1], draining: false },
        ],
        minBalanceXlm: 50,
        onLowBalance: (balance, publicKey, draining) => {
          alerts.push({ publicKey, balance, draining });
        },
      });

      await monitor.checkAllBalances();

      expect(alerts).toEqual([{ publicKey: accounts[0].publicKey, balance: 5, draining: true }]);
    });
  });

  describe("periodic reconciliation", () => {
    const account = {
      publicKey: "GSPONSORRECONCILE000000000000000000000000000000000000000",
      weight: 1,
    };

    function makeClient(balances: Record<string, string>) {
      return {
        horizon: {
          loadAccount: vi.fn().mockImplementation((publicKey: string) =>
            Promise.resolve({
              balances: [{ asset_type: "native", balance: balances[publicKey] }],
            }),
          ),
        },
      } as unknown as StellarClient;
    }

    it("produces no discrepancy when balances match internal records", async () => {
      const client = makeClient({ [account.publicKey]: "100.0000000" });
      const onDiscrepancy = vi.fn();

      const monitor = new SponsorMonitorService({
        client,
        sponsorAccounts: [account],
        minBalanceXlm: 50,
        onDiscrepancy,
      });

      const result = await monitor.reconcileBalances({
        [account.publicKey]: 100,
      });

      expect(result.discrepancies).toHaveLength(0);
      expect(onDiscrepancy).not.toHaveBeenCalled();
    });

    it("emits typed discrepancy alerts when balances mismatch internal records", async () => {
      const client = makeClient({ [account.publicKey]: "80.0000000" });
      const discrepancies: Array<{
        publicKey: string;
        expected: number;
        actual: number;
        difference: number;
      }> = [];

      const monitor = new SponsorMonitorService({
        client,
        sponsorAccounts: [account],
        minBalanceXlm: 50,
        onDiscrepancy: (discrepancy) => {
          discrepancies.push(discrepancy);
        },
      });

      const result = await monitor.reconcileBalances({
        [account.publicKey]: 100,
      });

      expect(result.discrepancies).toHaveLength(1);
      expect(discrepancies).toEqual([
        {
          publicKey: account.publicKey,
          expected: 100,
          actual: 80,
          difference: -20,
        },
      ]);
    });

    it("logs reconciliation failures without stopping monitoring", async () => {
      const client = {
        horizon: {
          loadAccount: vi.fn().mockRejectedValue(new Error("horizon unavailable")),
        },
      } as unknown as StellarClient;

      const onError = vi.fn();

      const monitor = new SponsorMonitorService({
        client,
        sponsorAccounts: [account],
        minBalanceXlm: 50,
        onError,
      });

      monitor.start();
      expect(monitor.isRunning).toBe(true);

      const result = await monitor.reconcileBalances({
        [account.publicKey]: 100,
      });

      expect(result.discrepancies).toHaveLength(0);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toMatchObject({ publicKey: account.publicKey });
      expect(onError).toHaveBeenCalledTimes(1);
      expect(monitor.isRunning).toBe(true);

      monitor.stop();
    });

    it("runs reconciliation per configured account", async () => {
      const secondAccount = {
        publicKey: "GSPONSORRECONCILE2_00000000000000000000000000000000000000",
        weight: 1,
      };

      const client = makeClient({
        [account.publicKey]: "100.0000000",
        [secondAccount.publicKey]: "40.0000000",
      });

      const monitor = new SponsorMonitorService({
        client,
        sponsorAccounts: [account, secondAccount],
        minBalanceXlm: 50,
      });

      const result = await monitor.reconcileBalances({
        [account.publicKey]: 100,
        [secondAccount.publicKey]: 50,
      });

      expect(client.horizon.loadAccount).toHaveBeenCalledTimes(2);
      expect(client.horizon.loadAccount).toHaveBeenCalledWith(account.publicKey);
      expect(client.horizon.loadAccount).toHaveBeenCalledWith(secondAccount.publicKey);
      expect(result.discrepancies).toEqual([
        {
          publicKey: secondAccount.publicKey,
          expected: 50,
          actual: 40,
          difference: -10,
        },
      ]);
    });
  });
});
