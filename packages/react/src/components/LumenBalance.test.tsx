import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  value: { balance: undefined as string | undefined, loading: false, error: null as Error | null, refetch: vi.fn() },
}));
vi.mock("../use-balance.js", () => ({ useBalance: vi.fn(() => state.value) }));
vi.mock("@lumen/core", () => ({ formatAmount: (a: string) => `fmt(${a})` }));

import { LumenBalance } from "./LumenBalance.js";
import { useBalance } from "../use-balance.js";

const set = (v: Partial<typeof state.value>) => {
  state.value = { balance: undefined, loading: false, error: null, refetch: vi.fn(), ...v };
};

beforeEach(() => set({}));

describe("LumenBalance", () => {
  it("passes props to useBalance", () => {
    render(<LumenBalance walletId="GA" assetCode="USDC" refreshInterval={0} />);
    expect(useBalance).toHaveBeenCalledWith("GA", "USDC", 0);
  });

  it("renders the loading skeleton and disables refresh", () => {
    set({ loading: true });
    render(<LumenBalance walletId="GA" />);
    expect(screen.getByRole("status")).toHaveAttribute("aria-label", "Loading balance…");
    const btn = screen.getByRole("button", { name: "Refreshing balance" });
    expect(btn).toBeDisabled();
  });

  it("uses renderLoading when provided", () => {
    set({ loading: true });
    render(<LumenBalance walletId="GA" renderLoading={() => <p>wait</p>} />);
    expect(screen.getByText("wait")).toBeInTheDocument();
  });

  it("renders error state and custom renderError", () => {
    set({ error: new Error("boom") });
    const { rerender } = render(<LumenBalance walletId="GA" />);
    expect(screen.getByRole("alert")).toHaveTextContent("boom");
    rerender(<LumenBalance walletId="GA" renderError={(e) => <p>custom {e.message}</p>} />);
    expect(screen.getByText("custom boom")).toBeInTheDocument();
  });

  it("renders a dash for empty balance with XLM default", () => {
    render(<LumenBalance walletId="GA" />);
    expect(screen.getByText("—", { exact: false })).toBeInTheDocument();
    expect(screen.getByLabelText("XLM")).toBeInTheDocument();
  });

  it("formats populated balance with asset code", () => {
    set({ balance: "12.5" });
    render(<LumenBalance walletId="GA" assetCode="USDC" className="extra" />);
    expect(screen.getByText("fmt(12.5)", { exact: false })).toBeInTheDocument();
    expect(screen.getByLabelText("USDC")).toBeInTheDocument();
  });

  it("keeps showing balance while refreshing", () => {
    set({ balance: "1", loading: true });
    render(<LumenBalance walletId="GA" />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("fmt(1)", { exact: false })).toBeInTheDocument();
  });

  it("uses renderBalance with formatted value", () => {
    set({ balance: "3" });
    render(<LumenBalance walletId="GA" renderBalance={(b) => <b>{`bal:${b}`}</b>} />);
    expect(screen.getByText("bal:fmt(3)")).toBeInTheDocument();
  });

  it("calls refetch on click and forwards button props", () => {
    const refetch = vi.fn(async () => {});
    set({ balance: "1", refetch });
    const { container } = render(
      <LumenBalance walletId="GA" className="extra" refreshButtonProps={{ className: "mine", title: "t" }} />,
    );
    const btn = screen.getByRole("button", { name: "Refresh balance" });
    expect(btn).toHaveClass("lumen-balance__refresh-btn", "mine");
    expect(btn).toHaveAttribute("title", "t");
    expect(container.firstChild).toHaveClass("lumen-balance", "extra");
    fireEvent.click(btn);
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
