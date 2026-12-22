import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_NETWORK_PING_URLS, LumenNetworkBar } from "./LumenNetworkBar.js";

const lumen = vi.hoisted(() => ({
  value: {
    currentNetwork: "testnet" as "testnet" | "futurenet" | "mainnet",
    supportedNetworks: ["testnet", "mainnet"] as string[],
    switchNetwork: vi.fn(),
  },
}));

vi.mock("../context.js", () => ({ useLumen: () => lumen.value }));

const latency = () => screen.getByRole("status");

describe("LumenNetworkBar", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let now: number;

  beforeEach(() => {
    now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    lumen.value = { currentNetwork: "testnet", supportedNetworks: ["testnet", "mainnet"], switchNetwork: vi.fn() };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function respondAfter(ms: number, ok = true) {
    fetchMock.mockImplementation(async () => {
      now += ms;
      return { ok, status: ok ? 200 : 503 };
    });
  }

  it("shows the network badge and a good latency", async () => {
    respondAfter(120);
    render(<LumenNetworkBar pingInterval={0} />);
    expect(screen.getByText("Testnet")).toHaveAttribute("data-network", "testnet");
    expect(latency()).toHaveAttribute("data-status", "checking");
    await waitFor(() => expect(latency()).toHaveAttribute("data-status", "good"));
    expect(latency()).toHaveTextContent("120 ms");
    expect(fetchMock).toHaveBeenCalledWith(DEFAULT_NETWORK_PING_URLS.testnet, { method: "GET", cache: "no-store" });
  });

  it.each([
    [500, "fair"],
    [1500, "poor"],
  ])("marks %ims latency as %s (degraded)", async (ms, status) => {
    respondAfter(ms);
    render(<LumenNetworkBar pingInterval={0} />);
    await waitFor(() => expect(latency()).toHaveAttribute("data-status", status));
  });

  it("shows offline on failed or rejected pings", async () => {
    respondAfter(10, false);
    const { unmount } = render(<LumenNetworkBar pingInterval={0} />);
    await waitFor(() => expect(latency()).toHaveTextContent("Offline"));
    unmount();

    fetchMock.mockRejectedValue(new Error("network"));
    render(<LumenNetworkBar pingInterval={0} />);
    await waitFor(() => expect(latency()).toHaveAttribute("data-status", "offline"));
  });

  it("uses custom ping urls and re-pings on an interval", async () => {
    vi.useFakeTimers();
    respondAfter(10);
    render(<LumenNetworkBar pingInterval={1000} pingUrls={{ testnet: "https://custom" }} />);
    expect(fetchMock).toHaveBeenCalledWith("https://custom", expect.anything());
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });

  it("switches networks via the selector", () => {
    respondAfter(10);
    render(<LumenNetworkBar pingInterval={0} />);
    fireEvent.change(screen.getByLabelText("Select network"), { target: { value: "mainnet" } });
    expect(lumen.value.switchNetwork).toHaveBeenCalledWith("mainnet");
  });

  it("hides the selector with a single network", () => {
    respondAfter(10);
    lumen.value = { ...lumen.value, currentNetwork: "mainnet", supportedNetworks: ["mainnet"] };
    render(<LumenNetworkBar pingInterval={0} />);
    expect(screen.queryByLabelText("Select network")).toBeNull();
    expect(screen.getByText("Mainnet")).toBeInTheDocument();
  });
});
