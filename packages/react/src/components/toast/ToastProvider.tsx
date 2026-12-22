import React, { useState, useCallback, useEffect, useRef } from "react";
import type { Toast, ToastAction, ToastContextValue, ToastStatus, TransactionLifecycleEvent, LumenToastProviderProps } from "./types.js";
import { ToastContext } from "./context.js";
import { LumenToastContainer } from "./ToastView.js";

export function LumenToastProvider({
  children,
  maxToasts = 5,
  defaultDuration = 5000,
  position = "top-right",
}: LumenToastProviderProps): React.ReactElement {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const [announcement, setAnnouncement] = useState("");
  const lastAnnouncedIdRef = useRef<string | null>(null);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const addToast = useCallback(
    (toast: Omit<Toast, "id" | "createdAt">): string => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      const newToast: Toast = {
        ...toast,
        id,
        createdAt: Date.now(),
        duration: toast.duration ?? defaultDuration,
      };

      setToasts((prev) => {
        const filtered = prev.slice(-maxToasts + 1);
        return [...filtered, newToast];
      });

      if (lastAnnouncedIdRef.current !== id) {
        lastAnnouncedIdRef.current = id;
        const live = toast.status === "error" ? "assertive" : "polite";
        setAnnouncement(`${live}:${toast.message}`);
      }

      // Auto-dismiss if duration > 0
      if (newToast.duration && newToast.duration > 0) {
        const timer = setTimeout(() => {
          removeToast(id);
        }, newToast.duration);
        timersRef.current.set(id, timer);
      }

      return id;
    },
    [defaultDuration, maxToasts, removeToast]
  );

  const clearToasts = useCallback(() => {
    setToasts([]);
    timersRef.current.forEach((timer) => clearTimeout(timer));
    timersRef.current.clear();
  }, []);

  const dispatchTransactionEvent = useCallback(
    (
      event: TransactionLifecycleEvent,
      message: string,
      options?: {
        transactionHash?: string;
        actions?: ToastAction[];
        duration?: number;
      }
    ): string => {
      const status: ToastStatus = {
        signing: "loading",
        cosigning: "loading",
        fee_bumping: "loading",
        confirmed: "success",
        failed: "error",
      }[event];

      const actions = options?.actions ?? [];
      
      // Add "View on Stellar Expert" action if transaction hash is provided
      if (options?.transactionHash && event === "confirmed") {
        actions.push({
          label: "View on Stellar Expert",
          onClick: () => {
            window.open(`https://stellar.expert/explorer/testnet/tx/${options.transactionHash}`, "_blank");
          },
          variant: "secondary",
        });
      }

      return addToast({
        message,
        status,
        lifecycleEvent: event,
        actions,
        duration: options?.duration,
      });
    },
    [addToast]
  );

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      timersRef.current.forEach((timer) => clearTimeout(timer));
    };
  }, []);

  const contextValue: ToastContextValue = {
    toasts,
    addToast,
    removeToast,
    clearToasts,
    dispatchTransactionEvent,
  };

  const liveMode = announcement.startsWith("assertive:") ? "assertive" : "polite";
  const liveText = announcement.replace(/^(assertive|polite):/, "");

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <div
        className="lumen-toast-sr-announcer"
        role={liveMode === "assertive" ? "alert" : "status"}
        aria-live={liveMode}
        aria-atomic="true"
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: "hidden",
          clip: "rect(0, 0, 0, 0)",
          whiteSpace: "nowrap",
          border: 0,
        }}
      >
        {liveText}
      </div>
      <LumenToastContainer toasts={toasts} onRemove={removeToast} position={position} />
    </ToastContext.Provider>
  );
}
