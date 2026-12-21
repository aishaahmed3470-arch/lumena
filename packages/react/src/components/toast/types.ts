import type React from "react";

export type ToastStatus = "info" | "success" | "warning" | "error" | "loading";

export type TransactionLifecycleEvent =
  | "signing"
  | "cosigning"
  | "fee_bumping"
  | "confirmed"
  | "failed";

export interface ToastAction {
  /** Button label */
  label: string;
  /** Click handler */
  onClick: () => void;
  /** Optional button variant */
  variant?: "primary" | "secondary";
}

export interface Toast {
  /** Unique identifier for the toast */
  id: string;
  /** Toast message */
  message: string;
  /** Status type for styling */
  status: ToastStatus;
  /** Optional transaction lifecycle event for badge */
  lifecycleEvent?: TransactionLifecycleEvent;
  /** Optional actionable buttons */
  actions?: ToastAction[];
  /** Auto-dismiss duration in milliseconds. Set to 0 to disable. Defaults to 5000. */
  duration?: number;
  /** Timestamp when the toast was created */
  createdAt: number;
}

export interface ToastContextValue {
  /** Current toasts */
  toasts: Toast[];
  /** Add a new toast */
  addToast: (toast: Omit<Toast, "id" | "createdAt">) => string;
  /** Remove a toast by ID */
  removeToast: (id: string) => void;
  /** Clear all toasts */
  clearToasts: () => void;
  /** Dispatch a transaction lifecycle notification */
  dispatchTransactionEvent: (
    event: TransactionLifecycleEvent,
    message: string,
    options?: {
      transactionHash?: string;
      actions?: ToastAction[];
      duration?: number;
    }
  ) => string;
}

export interface LumenToastProviderProps {
  children: React.ReactNode;
  /** Maximum number of toasts to display at once. Defaults to 5. */
  maxToasts?: number;
  /** Default auto-dismiss duration in milliseconds. Defaults to 5000. */
  defaultDuration?: number;
  /** Position of the toast container. Defaults to "top-right". */
  position?: "top-right" | "top-left" | "bottom-right" | "bottom-left";
}
