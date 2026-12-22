import React from 'react';
import type { LumenQrScannerProps } from './parse.js';
import type { UseQrScannerResult } from './useQrScanner.js';

export interface QrScannerViewProps extends Pick<LumenQrScannerProps, 'className' | 'style'> {
  scanner: UseQrScannerResult;
}

/** Presentational markup for the QR scanner. */
export function QrScannerView({ scanner, className, style }: QrScannerViewProps) {
  const {
    videoRef,
    canvasRef,
    isScanning,
    facingMode,
    devices,
    deviceId,
    flashOn,
    flashSupported,
    error,
    manualInput,
    setManualInput,
    showManualFallback,
    startStream,
    switchCamera,
    selectDevice,
    toggleFlash,
    submitManual,
  } = scanner;

  return (
    <div
      className={className}
      style={{ position: 'relative', ...style }}
      data-testid="lumen-qr-scanner"
      data-scanning={isScanning ? 'true' : 'false'}
    >
      <video
        ref={videoRef}
        data-testid="lumen-qr-video"
        playsInline
        muted
        style={{ width: '100%', display: 'block' }}
      />
      <canvas ref={canvasRef} data-testid="lumen-qr-canvas" style={{ display: 'none' }} />

      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button
          type="button"
          data-testid="lumen-qr-switch-camera"
          onClick={() => void switchCamera()}
        >
          Switch Camera
        </button>

        <button
          type="button"
          data-testid="lumen-qr-toggle-flash"
          onClick={() => void toggleFlash()}
          disabled={!flashSupported}
          aria-pressed={flashOn}
        >
          {flashOn ? 'Flash On' : 'Flash Off'}
        </button>

        {!isScanning && (
          <button
            type="button"
            data-testid="lumen-qr-start"
            onClick={() => void startStream({ facingMode })}
          >
            Start Camera
          </button>
        )}
      </div>

      {devices.length > 1 && (
        <select
          data-testid="lumen-qr-device-select"
          value={deviceId ?? ''}
          onChange={(e) => {
            const id = e.target.value;
            if (id) void selectDevice(id);
          }}
          style={{ marginTop: 8 }}
        >
          <option value="">Default camera</option>
          {devices.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label}
            </option>
          ))}
        </select>
      )}

      {error && (
        <div data-testid="lumen-qr-error" role="alert" style={{ color: 'red', marginTop: 8 }}>
          {error.message}
          {showManualFallback && (
            <p style={{ marginTop: 8 }}>
              Camera access was denied or is unavailable. Paste a Stellar address or payment URI
              below instead.
            </p>
          )}
        </div>
      )}

      <div
        data-testid="lumen-qr-manual-entry"
        style={{ marginTop: 12 }}
        role="region"
        aria-label="Enter address manually"
      >
        <label htmlFor="lumen-qr-manual-input" style={{ display: 'block', marginBottom: 4 }}>
          Paste Stellar address or payment URI
        </label>
        <input
          id="lumen-qr-manual-input"
          type="text"
          value={manualInput}
          onChange={(e) => setManualInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submitManual();
          }}
          style={{ width: '100%', padding: 8 }}
          placeholder="G… or web+stellar:pay"
        />
        <button type="button" onClick={submitManual} style={{ marginTop: 8 }}>
          Use address
        </button>
      </div>
    </div>
  );
}
