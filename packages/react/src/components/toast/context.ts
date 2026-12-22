import { createContext, useContext } from "react";
import type { ToastContextValue } from "./types.js";

export const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error("useToast must be used within a LumenToastProvider");
  }
  return context;
}
