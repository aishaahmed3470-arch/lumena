import { act, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./tokens", () => ({
  lightTokens: { name: "light" },
  darkTokens: { name: "dark" },
  tokensToCssVariables: (t: { name: string }) => ({ "--lumen-mode": t.name }),
}));

import { LumenThemeProvider, useLumenTheme } from "./LumenThemeProvider.js";

type Listener = (e: { matches: boolean }) => void;

function mockMatchMedia(matches: boolean, legacy = false) {
  const listeners = new Set<Listener>();
  const mql: Record<string, unknown> = { matches };
  if (legacy) {
    mql.addListener = (l: Listener) => listeners.add(l);
    mql.removeListener = (l: Listener) => listeners.delete(l);
  } else {
    mql.addEventListener = (_: string, l: Listener) => listeners.add(l);
    mql.removeEventListener = (_: string, l: Listener) => listeners.delete(l);
  }
  vi.stubGlobal("matchMedia", vi.fn(() => mql));
  return {
    listeners,
    emit: (dark: boolean) => act(() => listeners.forEach((l) => l({ matches: dark }))),
  };
}

const wrap =
  (props: Record<string, unknown> = {}) =>
  ({ children }: { children: React.ReactNode }) => (
    <LumenThemeProvider {...props}>{children}</LumenThemeProvider>
  );

afterEach(() => vi.unstubAllGlobals());

describe("LumenThemeProvider", () => {
  it("follows the system theme and its changes", () => {
    const media = mockMatchMedia(true);
    const { result, unmount } = renderHook(() => useLumenTheme(), { wrapper: wrap() });
    expect(result.current.mode).toBe("system");
    expect(result.current.resolvedTheme).toBe("dark");
    media.emit(false);
    expect(result.current.resolvedTheme).toBe("light");
    unmount();
    expect(media.listeners.size).toBe(0);
  });

  it("supports the legacy addListener API", () => {
    const media = mockMatchMedia(false, true);
    const { result, unmount } = renderHook(() => useLumenTheme(), { wrapper: wrap() });
    media.emit(true);
    expect(result.current.resolvedTheme).toBe("dark");
    unmount();
    expect(media.listeners.size).toBe(0);
  });

  it("defaults to light when matchMedia is unavailable", () => {
    vi.stubGlobal("matchMedia", undefined);
    const { result } = renderHook(() => useLumenTheme(), { wrapper: wrap() });
    expect(result.current.resolvedTheme).toBe("light");
    expect(result.current.tokens).toEqual({ name: "light" });
  });

  it("toggles and sets mode when uncontrolled", () => {
    mockMatchMedia(false);
    const onModeChange = vi.fn();
    const { result } = renderHook(() => useLumenTheme(), {
      wrapper: wrap({ defaultMode: "light", onModeChange }),
    });
    act(() => result.current.toggleTheme());
    expect(result.current.mode).toBe("dark");
    expect(result.current.tokens).toEqual({ name: "dark" });
    act(() => result.current.setMode("light"));
    expect(result.current.mode).toBe("light");
    expect(onModeChange).toHaveBeenCalledWith("dark");
  });

  it("does not change mode internally when controlled", () => {
    mockMatchMedia(false);
    const onModeChange = vi.fn();
    const { result } = renderHook(() => useLumenTheme(), {
      wrapper: wrap({ mode: "dark", onModeChange }),
    });
    act(() => result.current.toggleTheme());
    expect(onModeChange).toHaveBeenCalledWith("light");
    expect(result.current.mode).toBe("dark");
  });

  it("renders a wrapper with theme attributes and CSS variables", () => {
    mockMatchMedia(false);
    render(
      <LumenThemeProvider defaultMode="dark" className="extra">
        <span>child</span>
      </LumenThemeProvider>,
    );
    const wrapper = screen.getByText("child").parentElement!;
    expect(wrapper.getAttribute("data-lumen-theme")).toBe("dark");
    expect(wrapper.className).toBe("lumen-root extra");
    expect(wrapper.style.getPropertyValue("--lumen-mode")).toBe("dark");
  });

  it("applies variables to the document root without a wrapper and restores them", () => {
    mockMatchMedia(false);
    const root = document.documentElement;
    root.setAttribute("data-lumen-theme", "previous");
    const { unmount } = render(<LumenThemeProvider defaultMode="dark" noWrapper />);
    expect(root.getAttribute("data-lumen-theme")).toBe("dark");
    expect(root.style.getPropertyValue("--lumen-mode")).toBe("dark");
    unmount();
    expect(root.getAttribute("data-lumen-theme")).toBe("previous");
    expect(root.style.getPropertyValue("--lumen-mode")).toBe("");
    root.removeAttribute("data-lumen-theme");
  });
});

describe("useLumenTheme", () => {
  it("throws outside the provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderHook(() => useLumenTheme())).toThrow(/within a <LumenThemeProvider>/);
  });
});
