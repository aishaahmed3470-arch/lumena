/**
 * RSC-safe entrypoint for `@lumen/react/server` and the `react-server`
 * condition. Exports only code with no client hooks, context or DOM access.
 */
export { parseQrPayload } from "./components/qr-scanner/parse.js";
export type {
  LumenQrScanResult,
  LumenQrScanResultType,
} from "./components/qr-scanner/parse.js";
