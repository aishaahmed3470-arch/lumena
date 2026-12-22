/**
 * LumenToast — Toast Notification Dispatcher
 *
 * Lightweight toast notification manager for transaction lifecycle events.
 * Supports automatic dismissal, status badges, and actionable buttons.
 *
 * Transaction lifecycle events:
 * - signing: Transaction is being signed by the user
 * - cosigning: Multi-device co-signing in progress
 * - fee_bumping: Fee bump operation in progress
 * - confirmed: Transaction confirmed on the network
 * - failed: Transaction failed
 */

import React, { useState, useEffect } from "react";
import type { Toast, ToastAction, ToastStatus, TransactionLifecycleEvent } from "./toast/types.js";
import { LumenToastItem } from "./toast/ToastItem.js";

export type {
  ToastStatus,
  TransactionLifecycleEvent,
  ToastAction,
  Toast,
  ToastContextValue,
  LumenToastProviderProps,
} from "./toast/types.js";
export { LumenToastProvider } from "./toast/ToastProvider.js";
export { useToast } from "./toast/context.js";

// ---------------------------------------------------------------------------
// Convenience Component (for direct usage without provider)
// ---------------------------------------------------------------------------

export interface LumenToastProps {
  /** Toast message */
  message: string;
  /** Status type */
  status?: ToastStatus;
  /** Optional transaction lifecycle event */
  lifecycleEvent?: TransactionLifecycleEvent;
  /** Optional actionable buttons */
  actions?: ToastAction[];
  /** Auto-dismiss duration in milliseconds. Set to 0 to disable. */
  duration?: number;
  /** Callback when toast is dismissed */
  onDismiss?: () => void;
}

/**
 * Standalone toast component for simple use cases.
 * For advanced usage with multiple toasts, use LumenToastProvider + useToast hook.
 */
export function LumenToast({
  message,
  status = "info",
  lifecycleEvent,
  actions,
  duration = 5000,
  onDismiss,
}: LumenToastProps): React.ReactElement | null {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (duration > 0) {
      const timer = setTimeout(() => {
        setVisible(false);
        onDismiss?.();
      }, duration);
      return () => clearTimeout(timer);
    }
  }, [duration, onDismiss]);

  if (!visible) return null;

  const toast: Toast = {
    id: "standalone",
    message,
    status,
    lifecycleEvent,
    actions,
    duration,
    createdAt: Date.now(),
  };

  return (
    <div
      className="lumen-toast-standalone"
      style={{
        position: "fixed",
        top: "1rem",
        right: "1rem",
        zIndex: 9999,
      }}
    >
      <LumenToastItem toast={toast} onRemove={() => {
        setVisible(false);
        onDismiss?.();
      }} />
    </div>
  );
}
