import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LumenErrorBoundary,
  buildDiagnosticsPayload,
  sanitizeDiagnostics,
  type LumenErrorFallbackProps,
} from "./LumenErrorBoundary.js";

const state = { shouldThrow: true };
function Bomb() {
  if (state.shouldThrow) throw new Error("kaboom");
  return <p>recovered</p>;
}

describe("sanitizeDiagnostics", () => {
  it("redacts sensitive keys recursively and handles special values", () => {
    const circular: Record<string, unknown> = { name: "c" };
    circular.self = circular;
    const result = sanitizeDiagnostics({
      secretKey: "S...",
      nested: { mnemonic: "words", ok: 1, list: [{ apiKey: "x" }] },
      map: new Map<string, unknown>([["password", "p"], ["fine", true]]),
      set: new Set([1]),
      date: new Date("2026-01-01T00:00:00Z"),
      fn: () => 1,
      sym: Symbol("s"),
      err: new Error("e"),
      circular,
      nil: null,
    }) as Record<string, any>;

    expect(result.secretKey).toBe("[REDACTED]");
    expect(result.nested).toEqual({ mnemonic: "[REDACTED]", ok: 1, list: [{ apiKey: "[REDACTED]" }] });
    expect(result.map).toEqual({ password: "[REDACTED]", fine: true });
    expect(result.set).toEqual([1]);
    expect(result.date).toBe("2026-01-01T00:00:00.000Z");
    expect(result.fn).toBe("[Function]");
    expect(result.sym).toBe("Symbol(s)");
    expect(result.err).toMatchObject({ name: "Error", message: "e" });
    expect(result.circular.self).toBe("[Circular]");
    expect(result.nil).toBeNull();
  });

  it("caps recursion depth", () => {
    expect(sanitizeDiagnostics({}, new WeakSet(), 21)).toBe("[MaxDepthExceeded]");
  });
});

describe("buildDiagnosticsPayload", () => {
  it("includes the error, component stack and sanitized context", () => {
    const payload = JSON.parse(
      buildDiagnosticsPayload(new Error("x"), { componentStack: "at Foo" } as React.ErrorInfo, { token: "t", a: 1 }),
    );
    expect(payload.error.message).toBe("x");
    expect(payload.componentStack).toBe("at Foo");
    expect(payload.context).toEqual({ token: "[REDACTED]", a: 1 });
  });

  it("falls back when context cannot be serialised", () => {
    const payload = JSON.parse(buildDiagnosticsPayload(new Error("x"), null, { big: BigInt(1) }));
    expect(payload.error.stack).toBe("[Unserializable]");
    expect(payload.context).toBeNull();
  });
});

describe("LumenErrorBoundary", () => {
  beforeEach(() => {
    state.shouldThrow = true;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it("renders children when nothing throws", () => {
    state.shouldThrow = false;
    render(<LumenErrorBoundary><Bomb /></LumenErrorBoundary>);
    expect(screen.getByText("recovered")).toBeInTheDocument();
  });

  it("shows the fallback, calls onError and resets", () => {
    const onError = vi.fn(() => {
      throw new Error("reporter broke");
    });
    render(<LumenErrorBoundary onError={onError}><Bomb /></LumenErrorBoundary>);
    expect(screen.getByTestId("lumen-error-boundary-fallback")).toHaveTextContent("Something went wrong");
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "kaboom" }), expect.anything());

    state.shouldThrow = false;
    fireEvent.click(screen.getByTestId("lumen-error-boundary-reset"));
    expect(screen.getByText("recovered")).toBeInTheDocument();
  });

  it("copies sanitized diagnostics via the clipboard API", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(
      <LumenErrorBoundary diagnosticsContext={{ privateKey: "S123", wallet: "G1" }}>
        <Bomb />
      </LumenErrorBoundary>,
    );
    await act(async () => fireEvent.click(screen.getByTestId("lumen-error-boundary-copy")));
    const text = writeText.mock.calls[0][0] as string;
    expect(text).toContain("kaboom");
    expect(text).toContain("G1");
    expect(text).not.toContain("S123");
  });

  it("falls back to execCommand when the clipboard API fails", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    const execCommand = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
    let copy!: () => Promise<boolean>;
    render(
      <LumenErrorBoundary
        fallback={(props: LumenErrorFallbackProps) => {
          copy = props.copyDiagnostics;
          return <pre data-testid="custom">{props.error.message}</pre>;
        }}
      >
        <Bomb />
      </LumenErrorBoundary>,
    );
    expect(screen.getByTestId("custom")).toHaveTextContent("kaboom");
    await expect(copy()).resolves.toBe(true);
    expect(execCommand).toHaveBeenCalledWith("copy");
  });
});
