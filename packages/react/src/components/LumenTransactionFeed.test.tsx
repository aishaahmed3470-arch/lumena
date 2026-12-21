import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LumenTransactionFeed } from "./LumenTransactionFeed.js";

const history = vi.hoisted(() => ({
  value: { transactions: [] as Record<string, unknown>[], isLoading: false, error: null as Error | null },
}));

vi.mock("../use-transaction-history.js", () => ({
  useTransactionHistory: () => history.value,
}));

vi.mock("@lumen/core", () => ({
  describeOperation: (op: { type: string }) => ({ summary: `summary:${op.type}` }),
}));

const NOW = new Date("2026-01-01T12:00:00Z").getTime();

describe("LumenTransactionFeed", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    history.value = { transactions: [], isLoading: false, error: null };
  });
  afterEach(() => vi.useRealTimers());

  it("shows the loading state", () => {
    history.value = { transactions: [], isLoading: true, error: null };
    render(<LumenTransactionFeed walletId="G1" />);
    expect(screen.getByText("Loading transactions…")).toBeInTheDocument();
  });

  it("shows errors", () => {
    history.value = { transactions: [], isLoading: false, error: new Error("horizon down") };
    render(<LumenTransactionFeed walletId="G1" />);
    expect(screen.getByRole("alert")).toHaveTextContent("horizon down");
  });

  it("shows the empty state with a custom message", () => {
    render(<LumenTransactionFeed walletId="G1" emptyMessage="Nothing here" />);
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
  });

  it("renders transactions newest first with status, icons and links", () => {
    history.value.transactions = [
      { id: "1", hash: "aaaaaaaaaaaaaaaa", successful: true, created_at: new Date(NOW - 2 * 3600_000).toISOString(), type: "payment" },
      { id: "2", status: "pending", asset_code: "USDC", createdAt: NOW - 30_000 },
      { id: "3", successful: false, assetCode: "BTC", created_at: NOW - 5 * 60_000 },
      { id: "4", created_at: NOW - 3 * 86400_000 },
      { id: "5", created_at: "not-a-date" },
    ];
    const { container } = render(<LumenTransactionFeed walletId="G1" network="public" />);
    const items = Array.from(container.querySelectorAll("li"));
    expect(items.map((li) => li.className.match(/--(\w+)$/)?.[1])).toEqual([
      "pending",
      "pending",
      "failed",
      "confirmed",
      "pending",
    ]);
    expect(screen.getByText("just now")).toBeInTheDocument();
    expect(screen.getByText("5m ago")).toBeInTheDocument();
    expect(screen.getByText("2h ago")).toBeInTheDocument();
    expect(screen.getByText("3d ago")).toBeInTheDocument();
    expect(screen.getByLabelText("USDC")).toHaveTextContent("$");
    expect(screen.getByLabelText("BTC")).toHaveTextContent("B");
    expect(screen.getByText("summary:payment")).toBeInTheDocument();
    expect(screen.getByText("aaaaaaaaaaaa…").closest("a")).toHaveAttribute(
      "href",
      "https://stellar.expert/explorer/public/tx/aaaaaaaaaaaaaaaa",
    );
    expect(screen.getByLabelText("Confirmed")).toBeInTheDocument();
    expect(screen.getByLabelText("Failed")).toBeInTheDocument();
  });

  it("announces feed updates and refreshes relative times", () => {
    history.value.transactions = [{ id: "1", created_at: NOW }];
    const { rerender } = render(<LumenTransactionFeed walletId="G1" />);
    expect(screen.getByText("1 transaction in feed")).toBeInTheDocument();

    history.value = { ...history.value, transactions: [...history.value.transactions, { id: "2", created_at: NOW }] };
    rerender(<LumenTransactionFeed walletId="G1" />);
    expect(screen.getByText("2 transactions in feed")).toBeInTheDocument();

    act(() => {
      vi.setSystemTime(NOW + 120_000);
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getAllByText("2m ago")).toHaveLength(2);
  });
});
