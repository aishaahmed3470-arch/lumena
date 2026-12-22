import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LumenQrScanner, parseQrPayload } from "./LumenQrScanner.js";

const ADDRESS = "GDLG3LO3ILCROFOFASXRWYNO2RHSGHA2BHK3M4PGELIL33WM63HCR7UA";

function makeStream(torch = false) {
  const track = {
    stop: vi.fn(),
    getCapabilities: () => ({ torch }),
    applyConstraints: vi.fn().mockResolvedValue(undefined),
  };
  return {
    track,
    stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream,
  };
}

function mockMediaDevices(getUserMedia: ReturnType<typeof vi.fn>, devices: Partial<MediaDeviceInfo>[] = []) {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia, enumerateDevices: vi.fn().mockResolvedValue(devices) },
  });
}

describe("parseQrPayload", () => {
  it("parses a plain address", () => {
    expect(parseQrPayload(` ${ADDRESS} `)).toEqual({ raw: ADDRESS, type: "address", destination: ADDRESS });
  });

  it("parses a SEP-0007 pay URI", () => {
    const uri = `web+stellar:pay?destination=${ADDRESS}&amount=5&memo=hi&asset_code=USDC&asset_issuer=${ADDRESS}`;
    const result = parseQrPayload(uri);
    expect(result).toMatchObject({ type: "sep0007", destination: ADDRESS, amount: "5", memo: "hi" });
    expect(result.asset).toBe(`USDC:${ADDRESS}`);
  });

  it("rejects unsupported operations and garbage", () => {
    expect(() => parseQrPayload("web+stellar:tx?xdr=AAA")).toThrow("Unsupported SEP-0007 operation: tx");
    expect(() => parseQrPayload("hello")).toThrow("Unrecognized QR code payload");
  });
});

describe("LumenQrScanner", () => {
  let rafCallbacks: FrameRequestCallback[];

  beforeEach(() => {
    rafCallbacks = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => rafCallbacks.push(cb));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("shows a manual fallback when permission is denied", async () => {
    const denied = Object.assign(new Error("Permission denied"), { name: "NotAllowedError" });
    mockMediaDevices(vi.fn().mockRejectedValue(denied));
    const onError = vi.fn();
    render(<LumenQrScanner onScan={vi.fn()} onError={onError} />);
    expect(await screen.findByTestId("lumen-qr-error")).toHaveTextContent(/denied or is unavailable/);
    expect(onError).toHaveBeenCalledWith(denied);
    expect(screen.getByTestId("lumen-qr-start")).toBeInTheDocument();
  });

  it("reports unsupported browsers", async () => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
    render(<LumenQrScanner onScan={vi.fn()} />);
    expect(await screen.findByText(/not supported in this browser/)).toBeInTheDocument();
  });

  it("does not start when autoStart is false", () => {
    const getUserMedia = vi.fn();
    mockMediaDevices(getUserMedia);
    render(<LumenQrScanner onScan={vi.fn()} autoStart={false} />);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(screen.getByTestId("lumen-qr-scanner")).toHaveAttribute("data-scanning", "false");
  });

  it("stops every track on unmount", async () => {
    const { stream, track } = makeStream();
    mockMediaDevices(vi.fn().mockResolvedValue(stream));
    const { unmount } = render(<LumenQrScanner onScan={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId("lumen-qr-scanner")).toHaveAttribute("data-scanning", "true"));
    unmount();
    expect(track.stop).toHaveBeenCalled();
  });

  it("releases a stream that resolves after unmount", async () => {
    const { stream, track } = makeStream();
    let resolve!: (s: MediaStream) => void;
    mockMediaDevices(vi.fn(() => new Promise<MediaStream>((r) => (resolve = r))));
    const { unmount } = render(<LumenQrScanner onScan={vi.fn()} />);
    unmount();
    await act(async () => resolve(stream));
    expect(track.stop).toHaveBeenCalled();
  });

  it("toggles the torch when supported and switches camera", async () => {
    const { stream, track } = makeStream(true);
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    mockMediaDevices(getUserMedia);
    render(<LumenQrScanner onScan={vi.fn()} />);
    const flash = await screen.findByTestId("lumen-qr-toggle-flash");
    await waitFor(() => expect(flash).not.toBeDisabled());
    fireEvent.click(flash);
    await waitFor(() => expect(flash).toHaveAttribute("aria-pressed", "true"));
    expect(track.applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] });

    fireEvent.click(screen.getByTestId("lumen-qr-switch-camera"));
    await waitFor(() => expect(getUserMedia).toHaveBeenLastCalledWith({ video: { facingMode: "user" }, audio: false }));
  });

  it("lists multiple cameras and selects a device", async () => {
    const { stream } = makeStream();
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    mockMediaDevices(getUserMedia, [
      { kind: "videoinput", deviceId: "a", label: "" },
      { kind: "videoinput", deviceId: "b", label: "Back" },
      { kind: "audioinput", deviceId: "m", label: "Mic" },
    ]);
    render(<LumenQrScanner onScan={vi.fn()} />);
    const select = await screen.findByTestId("lumen-qr-device-select");
    expect(screen.getByText("Camera 1")).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "b" } });
    await waitFor(() =>
      expect(getUserMedia).toHaveBeenLastCalledWith({ video: { deviceId: { exact: "b" } }, audio: false }),
    );
  });

  it("decodes frames and handles valid and invalid payloads", async () => {
    const { stream } = makeStream();
    mockMediaDevices(vi.fn().mockResolvedValue(stream));
    vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4);
    vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(10);
    vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(10);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
      getImageData: () => ({}) as ImageData,
    } as unknown as CanvasRenderingContext2D);

    const decoder = vi.fn().mockReturnValueOnce(ADDRESS).mockReturnValueOnce("junk");
    const onScan = vi.fn();
    const onError = vi.fn();
    render(<LumenQrScanner onScan={onScan} onError={onError} decoder={decoder} scanIntervalMs={0} />);
    await waitFor(() => expect(rafCallbacks.length).toBeGreaterThan(0));

    act(() => rafCallbacks.shift()!(1000));
    expect(onScan).toHaveBeenCalledWith({ raw: ADDRESS, type: "address", destination: ADDRESS });
    act(() => rafCallbacks.shift()!(2000));
    expect(onError).toHaveBeenCalledWith(new Error("Unrecognized QR code payload"));
  });

  it("accepts manual entry", () => {
    mockMediaDevices(vi.fn());
    const onScan = vi.fn();
    const onError = vi.fn();
    render(<LumenQrScanner onScan={onScan} onError={onError} autoStart={false} />);
    const input = screen.getByLabelText(/paste stellar address/i);
    fireEvent.change(input, { target: { value: "nope" } });
    fireEvent.click(screen.getByText("Use address"));
    expect(onError).toHaveBeenCalled();
    fireEvent.change(input, { target: { value: ADDRESS } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onScan).toHaveBeenCalledWith(expect.objectContaining({ destination: ADDRESS }));
  });
});
