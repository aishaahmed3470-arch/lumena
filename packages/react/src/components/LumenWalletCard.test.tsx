import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./LumenBalance.js", () => ({
  LumenBalance: (p: { walletId: string; assetCode?: string }) => (
    <span data-testid="balance">{`${p.walletId}:${p.assetCode ?? "XLM"}`}</span>
  ),
}));

import { LumenWalletCard } from "./LumenWalletCard.js";

const ADDRESS = "GDLG3LO3ILCROFOFASXRWYNO2RHSGHA2BHK3M4PGELIL33WM63HCR7UA";

beforeAll(() => {
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
});

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});
afterEach(() => vi.useRealTimers());

describe("LumenWalletCard", () => {
  it("renders truncated address, labels and balance", () => {
    render(<LumenWalletCard walletId={ADDRESS} assetCode="USDC" className="x" />);
    const region = screen.getByRole("region", { name: "Wallet card for GDLG…R7UA" });
    expect(region).toHaveClass("lumen-wallet-card", "x");
    expect(screen.getByLabelText(`Wallet address: ${ADDRESS}`)).toHaveTextContent("GDLG…R7UA");
    expect(screen.getByTestId("balance")).toHaveTextContent(`${ADDRESS}:USDC`);
  });

  it("respects custom truncation and leaves short addresses intact", () => {
    const { rerender } = render(
      <LumenWalletCard walletId={ADDRESS} addressPrefixLen={6} addressSuffixLen={2} />,
    );
    expect(screen.getByTitle(ADDRESS)).toHaveTextContent("GDLG3L…UA");
    rerender(<LumenWalletCard walletId="GSHORT" />);
    expect(screen.getByTitle("GSHORT")).toHaveTextContent("GSHORT");
  });

  it("copies the address and resets after 2s", async () => {
    vi.useFakeTimers();
    render(<LumenWalletCard walletId={ADDRESS} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy wallet address" }));
    });
    expect(writeText).toHaveBeenCalledWith(ADDRESS);
    expect(screen.getByRole("button", { name: "Address copied" })).toHaveTextContent("✓");
    expect(screen.getByRole("status")).toHaveTextContent("Address copied");
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole("button", { name: "Copy wallet address" })).toBeInTheDocument();
  });

  it("silently ignores clipboard failures", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    render(<LumenWalletCard walletId={ADDRESS} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy wallet address" }));
    });
    expect(screen.getByRole("button", { name: "Copy wallet address" })).toBeInTheDocument();
  });

  it("renders the QR code only when provided", () => {
    const { rerender } = render(<LumenWalletCard walletId={ADDRESS} />);
    expect(screen.queryByRole("img")).toBeNull();
    rerender(<LumenWalletCard walletId={ADDRESS} renderQrCode={(a) => <i>qr:{a}</i>} />);
    expect(screen.getByRole("img", { name: "Wallet QR code" })).toHaveTextContent(`qr:${ADDRESS}`);
  });

  it("hides history when empty and virtualizes long lists", () => {
    const { rerender } = render(<LumenWalletCard walletId={ADDRESS} transactions={[]} />);
    expect(screen.queryByRole("list")).toBeNull();
    const txs = Array.from({ length: 1000 }, (_, i) => ({ id: `tx-${i}-abcdefghijkl` })) as any[];
    rerender(<LumenWalletCard walletId={ADDRESS} transactions={txs} />);
    expect(screen.getByRole("list", { name: "Transaction history — 1000 items" })).toBeInTheDocument();
    const items = screen.getAllByRole("listitem");
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThan(1000);
    expect(items[0]).toHaveAttribute("aria-posinset", "1");
    expect(items[0]).toHaveAttribute("aria-setsize", "1000");
    expect(screen.getByLabelText("Transaction 1: tx-0-abcdefghijkl")).toHaveTextContent("tx-0-abcdefg…");
  });

  it("uses a custom renderTransaction", () => {
    render(
      <LumenWalletCard
        walletId={ADDRESS}
        transactions={[{ id: "a" }, { id: "b" }] as any}
        renderTransaction={(tx, i) => <span>{`row ${i} ${tx.id}`}</span>}
      />,
    );
    expect(screen.getByText("row 0 a")).toBeInTheDocument();
    expect(screen.getByText("row 1 b")).toBeInTheDocument();
  });
});
