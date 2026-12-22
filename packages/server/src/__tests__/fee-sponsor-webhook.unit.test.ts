import { describe, expect, it, vi } from "vitest";
import {
  Account,
  Asset,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import type { StellarClient } from "@lumen/core";
import type { WebhookDispatcher } from "../webhook/dispatcher.js";
import { FeeSponsorService } from "../fee-sponsor/service.js";
import { EnvSigner } from "../signers/EnvSigner.js";

describe("FeeSponsorService webhook events", () => {
  it("dispatches the fee-bump submitted event after successful network submission", async () => {
    const feePayer = Keypair.random();
    const source = Keypair.random();
    const transaction = new TransactionBuilder(new Account(source.publicKey(), "1"), {
      fee: BASE_FEE,
      networkPassphrase: Networks.STANDALONE,
    })
      .addOperation(
        Operation.payment({
          destination: Keypair.random().publicKey(),
          asset: Asset.native(),
          amount: "1",
        }),
      )
      .setTimeout(180)
      .build();
    transaction.sign(source);

    const dispatch = vi.fn().mockResolvedValue([]);
    const webhookDispatcher = { dispatch } as unknown as WebhookDispatcher;
    const client = {
      networkPassphrase: Networks.STANDALONE,
      horizon: {
        submitTransaction: vi.fn().mockResolvedValue({ successful: true, hash: "fee-bump-hash" }),
      },
    } as unknown as StellarClient;

    const service = new FeeSponsorService({
      client,
      signer: new EnvSigner(feePayer.secret()),
      webhookDispatcher,
    });

    await expect(service.submit(transaction.toXDR())).resolves.toEqual({
      hash: "fee-bump-hash",
      feeBumpHash: "fee-bump-hash",
    });
    expect(dispatch).toHaveBeenCalledWith("transaction.fee_bump.submitted", {
      feeSource: feePayer.publicKey(),
      hash: "fee-bump-hash",
      feeBumpHash: "fee-bump-hash",
    });
  });

  it("dispatches a reconciliation discrepancy event when sponsor balances drift from records", async () => {
    const feePayer = Keypair.random();
    const dispatch = vi.fn().mockResolvedValue([]);
    const webhookDispatcher = { dispatch } as unknown as WebhookDispatcher;
    const client = {
      networkPassphrase: Networks.STANDALONE,
      horizon: {
        loadAccount: vi.fn().mockResolvedValue({
          balances: [{ asset_type: "native", balance: "42.0000000" }],
        }),
      },
    } as unknown as StellarClient;

    const service = new FeeSponsorService({
      client,
      signer: new EnvSigner(feePayer.secret()),
      webhookDispatcher,
    });

    const result = await service.reconcileSponsorBalances([
      { sponsor: feePayer.publicKey(), recordedBalance: "40.0000000" },
    ]);

    expect(result.discrepancies).toHaveLength(1);
    expect(dispatch).toHaveBeenCalledWith("sponsor.balance.reconciliation_discrepancy", {
      sponsor: feePayer.publicKey(),
      recordedBalance: "40.0000000",
      onChainBalance: "42.0000000",
      difference: "2.0000000",
    });
  });

  it("does not dispatch a discrepancy event when sponsor balances match records", async () => {
    const feePayer = Keypair.random();
    const dispatch = vi.fn().mockResolvedValue([]);
    const webhookDispatcher = { dispatch } as unknown as WebhookDispatcher;
    const client = {
      networkPassphrase: Networks.STANDALONE,
      horizon: {
        loadAccount: vi.fn().mockResolvedValue({
          balances: [{ asset_type: "native", balance: "40.0000000" }],
        }),
      },
    } as unknown as StellarClient;

    const service = new FeeSponsorService({
      client,
      signer: new EnvSigner(feePayer.secret()),
      webhookDispatcher,
    });

    const result = await service.reconcileSponsorBalances([
      { sponsor: feePayer.publicKey(), recordedBalance: "40.0000000" },
    ]);

    expect(result.discrepancies).toHaveLength(0);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("dispatches withdrawal approval and audit events for thresholded withdrawals", async () => {
    const feePayer = Keypair.random();
    const approver = Keypair.random();
    const dispatch = vi.fn().mockResolvedValue([]);
    const webhookDispatcher = { dispatch } as unknown as WebhookDispatcher;
    const client = {
      networkPassphrase: Networks.STANDALONE,
      horizon: {
        loadAccount: vi.fn().mockResolvedValue({
          balances: [{ asset_type: "native", balance: "100.0000000" }],
        }),
      },
    } as unknown as StellarClient;

    const service = new FeeSponsorService({
      client,
      signer: new EnvSigner(feePayer.secret()),
      webhookDispatcher,
      withdrawalApprovalThreshold: "50.0000000",
    });

    const request = await service.requestWithdrawal({
      sponsor: feePayer.publicKey(),
      destination: Keypair.random().publicKey(),
      amount: "75.0000000",
    });

    expect(request.status).toBe("pending_approval");
    expect(dispatch).toHaveBeenCalledWith(
      "sponsor.withdrawal.approval_requested",
      expect.objectContaining({
        withdrawalId: request.id,
        sponsor: feePayer.publicKey(),
        amount: "75.0000000",
        threshold: "50.0000000",
      }),
    );

    const approved = await service.approveWithdrawal({
      withdrawalId: request.id,
      approver: approver.publicKey(),
    });

    expect(approved.status).toBe("approved");
    expect(dispatch).toHaveBeenCalledWith(
      "sponsor.withdrawal.approved",
      expect.objectContaining({
        withdrawalId: request.id,
        sponsor: feePayer.publicKey(),
        approver: approver.publicKey(),
        amount: "75.0000000",
      }),
    );
  });

  it("records an audit event when a withdrawal approval is rejected", async () => {
    const feePayer = Keypair.random();
    const approver = Keypair.random();
    const dispatch = vi.fn().mockResolvedValue([]);
    const webhookDispatcher = { dispatch } as unknown as WebhookDispatcher;
    const client = {
      networkPassphrase: Networks.STANDALONE,
      horizon: {
        loadAccount: vi.fn().mockResolvedValue({
          balances: [{ asset_type: "native", balance: "100.0000000" }],
        }),
      },
    } as unknown as StellarClient;

    const service = new FeeSponsorService({
      client,
      signer: new EnvSigner(feePayer.secret()),
      webhookDispatcher,
      withdrawalApprovalThreshold: "50.0000000",
    });

    const request = await service.requestWithdrawal({
      sponsor: feePayer.publicKey(),
      destination: Keypair.random().publicKey(),
      amount: "75.0000000",
    });

    const rejected = await service.rejectWithdrawal({
      withdrawalId: request.id,
      approver: approver.publicKey(),
      reason: "policy",
    });

    expect(rejected.status).toBe("rejected");
    expect(dispatch).toHaveBeenCalledWith(
      "sponsor.withdrawal.rejected",
      expect.objectContaining({
        withdrawalId: request.id,
        sponsor: feePayer.publicKey(),
        approver: approver.publicKey(),
        reason: "policy",
      }),
    );
  });

  it("does not require approval for withdrawals below the threshold", async () => {
    const feePayer = Keypair.random();
    const dispatch = vi.fn().mockResolvedValue([]);
    const webhookDispatcher = { dispatch } as unknown as WebhookDispatcher;
    const client = {
      networkPassphrase: Networks.STANDALONE,
      horizon: {
        loadAccount: vi.fn().mockResolvedValue({
          balances: [{ asset_type: "native", balance: "100.0000000" }],
        }),
      },
    } as unknown as StellarClient;

    const service = new FeeSponsorService({
      client,
      signer: new EnvSigner(feePayer.secret()),
      webhookDispatcher,
      withdrawalApprovalThreshold: "50.0000000",
    });

    const request = await service.requestWithdrawal({
      sponsor: feePayer.publicKey(),
      destination: Keypair.random().publicKey(),
      amount: "10.0000000",
    });

    expect(request.status).toBe("approved");
    expect(dispatch).not.toHaveBeenCalledWith(
      "sponsor.withdrawal.approval_requested",
      expect.anything(),
    );
  });
});
