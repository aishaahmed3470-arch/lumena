import { StrKey } from '@stellar/stellar-sdk';
import { parsePayUri } from '@lumen/core';

/**
 * Result of a successful QR scan.
 */
export interface LumenQrScanResult {
  /** The raw text that was decoded from the QR code. */
  raw: string;
  /** The type of the parsed payload. */
  type: 'address' | 'sep0007';
  /** The Stellar destination address (G...). */
  destination: string;
  /** Optional amount (only for SEP-0007 pay URIs). */
  amount?: string;
  /** Optional memo (only for SEP-0007 pay URIs). */
  memo?: string;
  /** Optional memo type (only for SEP-0007 pay URIs). */
  memoType?: string;
  /** Optional asset code (only for SEP-0007 pay URIs). */
  asset?: string;
  /** Optional network passphrase (only for SEP-0007 pay URIs). */
  network?: string;
}

/**
 * A decoder function that takes an ImageData frame and returns the decoded
 * text, or null if no QR code was found.
 */
export type LumenQrScanResultType = LumenQrScanResult['type'];

export type LumenQrDecoder = (imageData: ImageData) => string | null;

export interface LumenQrScannerProps {
  /** Called when a QR code is successfully decoded and parsed. */
  onScan: (result: LumenQrScanResult) => void;
  /** Called on camera permission errors or parse failures. */
  onError?: (error: Error) => void;
  /** Optional injected decoder (useful for testing). */
  decoder?: LumenQrDecoder;
  /** Optional className applied to the wrapper element. */
  className?: string;
  /** Optional style applied to the wrapper element. */
  style?: React.CSSProperties;
  /** Whether to automatically start the camera on mount. Defaults to true. */
  autoStart?: boolean;
  /** Interval in ms between decode attempts. Defaults to 250. */
  scanIntervalMs?: number;
}

export type FacingMode = 'user' | 'environment';

export interface VideoDeviceInfo {
  deviceId: string;
  label: string;
}

/**
 * Lightweight default QR decoder.
 *
 * This is a placeholder that relies on the browser's BarcodeDetector API when
 * available. If unavailable, it returns null (no code detected). Consumers can
 * inject a full decoder (e.g. jsQR) via the `decoder` prop.
 */
export const defaultDecoder: LumenQrDecoder = (imageData) => {
  const BarcodeDetectorCtor = (
    globalThis as unknown as {
      BarcodeDetector?: new (opts?: { formats?: string[] }) => {
        detect: (source: ImageData) => Promise<Array<{ rawValue: string }>>;
      };
    }
  ).BarcodeDetector;

  if (!BarcodeDetectorCtor) {
    return null;
  }

  // BarcodeDetector is async; we synchronously return null here and rely on
  // the async path in the component. This default is intentionally minimal.
  void imageData;
  return null;
};

/**
 * Parse a decoded QR string into a typed scan result.
 * Supports standard Stellar public keys and SEP-0007 `web+stellar:pay` URIs.
 */
export function parseQrPayload(raw: string): LumenQrScanResult {
  const trimmed = raw.trim();

  // Standard Stellar public key.
  if (StrKey.isValidEd25519PublicKey(trimmed)) {
    return {
      raw: trimmed,
      type: 'address',
      destination: trimmed,
    };
  }

  // SEP-0007 URI.
  const sep0007Prefix = 'web+stellar:';
  if (trimmed.toLowerCase().startsWith(sep0007Prefix)) {
    const rest = trimmed.slice(sep0007Prefix.length);
    const [operation] = rest.split('?');
    if (operation.toLowerCase() !== 'pay') {
      throw new Error(`Unsupported SEP-0007 operation: ${operation}`);
    }

    const params = parsePayUri(trimmed);

    const result: LumenQrScanResult = {
      raw: trimmed,
      type: 'sep0007',
      destination: params.destination,
    };

    if (params.amount) result.amount = params.amount;

    if (params.memo) result.memo = params.memo;

    if (params.memoType) result.memoType = params.memoType;

    if (params.assetCode && params.assetIssuer) {
      result.asset = `${params.assetCode}:${params.assetIssuer}`;
    }

    if (params.networkPassphrase) result.network = params.networkPassphrase;

    return result;
  }

  throw new Error('Unrecognized QR code payload');
}
