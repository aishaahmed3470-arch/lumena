import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LumenToast, LumenToastProvider, useToast, type ToastContextValue } from "./LumenToast.js";

let ctx: ToastContextValue;
function Capture() {
  ctx = useToast();
  return null;
}

function renderProvider(props: Partial<React.ComponentProps<typeof LumenToastProvider>> = {}) {
  return render(
    <LumenToastProvider {...props}>
      <Capture />
    </LumenToastProvider>,
  );
}

const toastMessages = (container: HTMLElement) =>
  Array.from(container.querySelectorAll(".lumen-toast")).map((el) => el.textContent);

describe("LumenToastProvider", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("throws when useToast is used outside the provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Capture />)).toThrow("useToast must be used within a LumenToastProvider");
  });

  it("auto-dismisses after the default duration", () => {
    const { container } = renderProvider({ defaultDuration: 1000 });
    act(() => void ctx.addToast({ message: "hello", status: "info" }));
    expect(toastMessages(container)).toHaveLength(1);
    act(() => vi.advanceTimersByTime(999));
    expect(toastMessages(container)).toHaveLength(1);
    act(() => vi.advanceTimersByTime(1));
    expect(container.querySelector(".lumen-toast-container")).toBeNull();
  });

  it("keeps toasts with duration 0", () => {
    const { container } = renderProvider();
    act(() => void ctx.addToast({ message: "sticky", status: "warning", duration: 0 }));
    act(() => vi.advanceTimersByTime(60_000));
    expect(toastMessages(container)).toHaveLength(1);
  });

  it("stacks up to maxToasts, dropping the oldest", () => {
    const { container } = renderProvider({ maxToasts: 2 });
    act(() => {
      ctx.addToast({ message: "one", status: "info" });
      ctx.addToast({ message: "two", status: "info" });
      ctx.addToast({ message: "three", status: "info" });
    });
    const messages = toastMessages(container).join("|");
    expect(messages).not.toContain("one");
    expect(messages).toContain("two");
    expect(messages).toContain("three");
  });

  it("removes and clears toasts", () => {
    const { container } = renderProvider();
    let id = "";
    act(() => {
      id = ctx.addToast({ message: "a", status: "info" });
      ctx.addToast({ message: "b", status: "info" });
    });
    act(() => ctx.removeToast(id));
    expect(toastMessages(container)).toHaveLength(1);
    act(() => ctx.clearToasts());
    expect(toastMessages(container)).toHaveLength(0);
  });

  it("closes via the close button", () => {
    const { container } = renderProvider();
    act(() => void ctx.addToast({ message: "bye", status: "success" }));
    fireEvent.click(screen.getByLabelText("Close notification"));
    expect(toastMessages(container)).toHaveLength(0);
  });

  it("runs action buttons", () => {
    const onClick = vi.fn();
    renderProvider();
    act(() => void ctx.addToast({ message: "m", status: "info", actions: [{ label: "Retry", onClick, variant: "primary" }] }));
    fireEvent.click(screen.getByText("Retry"));
    expect(onClick).toHaveBeenCalled();
  });

  it("announces errors assertively", () => {
    renderProvider();
    act(() => void ctx.addToast({ message: "boom", status: "error" }));
    expect(screen.getByRole("alert", { hidden: true })).toHaveTextContent("boom");
  });

  it("dispatches lifecycle events with badges and explorer link", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const { container } = renderProvider();
    act(() => void ctx.dispatchTransactionEvent("fee_bumping", "bumping"));
    expect(ctx.toasts[0]).toMatchObject({ status: "loading", lifecycleEvent: "fee_bumping" });
    expect(container.querySelector(".lumen-toast__badge")).toHaveTextContent("fee bumping");

    act(() => void ctx.dispatchTransactionEvent("confirmed", "done", { transactionHash: "abc" }));
    expect(ctx.toasts[1].status).toBe("success");
    fireEvent.click(screen.getByText("View on Stellar Expert"));
    expect(open).toHaveBeenCalledWith("https://stellar.expert/explorer/testnet/tx/abc", "_blank");

    act(() => void ctx.dispatchTransactionEvent("failed", "nope"));
    expect(ctx.toasts[2].status).toBe("error");
  });
});

describe("LumenToast (standalone)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("auto-dismisses and calls onDismiss", () => {
    const onDismiss = vi.fn();
    const { container } = render(<LumenToast message="hi" duration={500} onDismiss={onDismiss} />);
    expect(container.textContent).toContain("hi");
    act(() => vi.advanceTimersByTime(500));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(container.firstChild).toBeNull();
  });

  it("dismisses on close and stays without duration", () => {
    const onDismiss = vi.fn();
    const { container } = render(<LumenToast message="hi" duration={0} onDismiss={onDismiss} />);
    act(() => vi.advanceTimersByTime(10_000));
    expect(container.firstChild).not.toBeNull();
    fireEvent.click(screen.getByLabelText("Close notification"));
    expect(onDismiss).toHaveBeenCalled();
    expect(container.firstChild).toBeNull();
  });
});
