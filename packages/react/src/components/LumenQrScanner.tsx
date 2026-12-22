'use client';

import React from 'react';
import type { LumenQrScannerProps } from './qr-scanner/parse.js';
import { useQrScanner } from './qr-scanner/useQrScanner.js';
import { QrScannerView } from './qr-scanner/QrScannerView.js';

export type {
  LumenQrScanResult,
  LumenQrScanResultType,
  LumenQrDecoder,
  LumenQrScannerProps,
} from './qr-scanner/parse.js';
export { parseQrPayload } from './qr-scanner/parse.js';
export { useQrScanner } from './qr-scanner/useQrScanner.js';
export type { UseQrScannerOptions, UseQrScannerResult } from './qr-scanner/useQrScanner.js';
export { QrScannerView } from './qr-scanner/QrScannerView.js';

/**
 * LumenQrScanner
 *
 * A camera-based QR scanner for Stellar destination addresses and SEP-0007
 * payment URIs. Supports camera switching and a torch (flash) toggle.
 */
export function LumenQrScanner({ className, style, ...options }: LumenQrScannerProps) {
  const scanner = useQrScanner(options);
  return <QrScannerView scanner={scanner} className={className} style={style} />;
}

export default LumenQrScanner;
