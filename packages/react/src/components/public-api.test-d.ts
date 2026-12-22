// Type-level tests guarding the public API of the split Toast / QR modules (#444).
import { expectTypeOf, test } from "vitest";
import type React from "react";
import {
  LumenToast,
  LumenToastProvider,
  useToast,
  type LumenToastProps,
  type LumenToastProviderProps,
  type ToastContextValue,
} from "./LumenToast.js";
import {
  LumenQrScanner,
  parseQrPayload,
  type LumenQrScannerProps,
  type LumenQrScanResult,
  type LumenQrScanResultType,
} from "./LumenQrScanner.js";

test("toast exports keep their signatures", () => {
  expectTypeOf(LumenToast).parameter(0).toEqualTypeOf<LumenToastProps>();
  expectTypeOf(LumenToastProvider).parameter(0).toEqualTypeOf<LumenToastProviderProps>();
  expectTypeOf(useToast).returns.toEqualTypeOf<ToastContextValue>();
  expectTypeOf(LumenToastProvider).returns.toEqualTypeOf<React.ReactElement>();
});

test("qr scanner exports keep their signatures", () => {
  expectTypeOf(LumenQrScanner).parameter(0).toEqualTypeOf<LumenQrScannerProps>();
  expectTypeOf(parseQrPayload).returns.toEqualTypeOf<LumenQrScanResult>();
  expectTypeOf<LumenQrScanResultType>().toEqualTypeOf<"address" | "sep0007">();
});
