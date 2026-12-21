import React from "react";
import type { Toast, ToastAction, ToastContextValue, ToastStatus, TransactionLifecycleEvent, LumenToastProviderProps } from "./types.js";
import { LumenToastItem } from "./ToastItem.js";

interface LumenToastContainerProps {
  toasts: Toast[];
  onRemove: (id: string) => void;
  position: "top-right" | "top-left" | "bottom-right" | "bottom-left";
}

export function LumenToastContainer({
  toasts,
  onRemove,
  position,
}: LumenToastContainerProps): React.ReactElement | null {
  if (toasts.length === 0) return null;

  const positionStyles: Record<
    typeof position,
    React.CSSProperties
  > = {
    "top-right": {
      top: "1rem",
      right: "1rem",
    },
    "top-left": {
      top: "1rem",
      left: "1rem",
    },
    "bottom-right": {
      bottom: "1rem",
      right: "1rem",
    },
    "bottom-left": {
      bottom: "1rem",
      left: "1rem",
    },
  };

  return (
    <div
      className="lumen-toast-container"
      style={{
        position: "fixed",
        zIndex: 9999,
        display: "flex",
        flexDirection: "column",
        gap: "0.5rem",
        maxWidth: "400px",
        width: "100%",
        ...positionStyles[position],
      }}
      role="region"
      aria-label="Toast notifications"
    >
      {toasts.map((toast) => (
        <LumenToastItem key={toast.id} toast={toast} onRemove={onRemove} />
      ))}
    </div>
  );
}
