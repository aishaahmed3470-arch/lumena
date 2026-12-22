import React, { useState, useCallback, useEffect, useRef } from "react";
import type { Toast, ToastAction, ToastContextValue, ToastStatus, TransactionLifecycleEvent, LumenToastProviderProps } from "./types.js";

interface LumenToastItemProps {
  toast: Toast;
  onRemove: (id: string) => void;
}

export function LumenToastItem({ toast, onRemove }: LumenToastItemProps): React.ReactElement {
  const statusColors: Record<ToastStatus, { bg: string; border: string; icon: string }> = {
    info: {
      bg: "#e3f2fd",
      border: "#2196f3",
      icon: "ℹ️",
    },
    success: {
      bg: "#e8f5e9",
      border: "#4caf50",
      icon: "✓",
    },
    warning: {
      bg: "#fff3e0",
      border: "#ff9800",
      icon: "⚠️",
    },
    error: {
      bg: "#ffebee",
      border: "#f44336",
      icon: "✕",
    },
    loading: {
      bg: "#f5f5f5",
      border: "#9e9e9e",
      icon: "⟳",
    },
  };

  const lifecycleBadgeColors: Record<TransactionLifecycleEvent, string> = {
    signing: "#2196f3",
    cosigning: "#9c27b0",
    fee_bumping: "#ff9800",
    confirmed: "#4caf50",
    failed: "#f44336",
  };

  const colors = statusColors[toast.status];

  return (
    <div
      className="lumen-toast"
      style={{
        backgroundColor: colors.bg,
        border: `1px solid ${colors.border}`,
        borderRadius: "8px",
        padding: "1rem",
        boxShadow: "0 4px 12px rgba(0, 0, 0, 0.15)",
        display: "flex",
        flexDirection: "column",
        gap: "0.5rem",
        animation: "lumen-toast-slide-in 0.3s ease-out",
      }}
      role="presentation"
      aria-hidden="true"
    >
      {/* Header with icon and close button */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.5rem",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <span
            style={{
              fontSize: "1.25rem",
              lineHeight: 1,
            }}
            aria-hidden="true"
          >
            {toast.status === "loading" ? (
              <span
                style={{
                  display: "inline-block",
                  animation: "lumen-spin 1s linear infinite",
                }}
              >
                {colors.icon}
              </span>
            ) : (
              colors.icon
            )}
          </span>
          {toast.lifecycleEvent && (
            <span
              className="lumen-toast__badge"
              style={{
                fontSize: "0.75rem",
                fontWeight: 600,
                textTransform: "uppercase",
                padding: "0.125rem 0.5rem",
                borderRadius: "9999px",
                backgroundColor: lifecycleBadgeColors[toast.lifecycleEvent],
                color: "white",
              }}
            >
              {toast.lifecycleEvent.replace("_", " ")}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => onRemove(toast.id)}
          aria-label="Close notification"
          style={{
            background: "none",
            border: "none",
            cursor: "pointer",
            fontSize: "1.25rem",
            lineHeight: 1,
            padding: "0.25rem",
            color: "inherit",
            opacity: 0.6,
            transition: "opacity 0.2s",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.opacity = "1";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.opacity = "0.6";
          }}
        >
          ✕
        </button>
      </div>

      {/* Message */}
      <div
        style={{
          fontSize: "0.9rem",
          lineHeight: 1.4,
          color: "#333",
        }}
      >
        {toast.message}
      </div>

      {/* Actions */}
      {toast.actions && toast.actions.length > 0 && (
        <div
          style={{
            display: "flex",
            gap: "0.5rem",
            marginTop: "0.25rem",
            flexWrap: "wrap",
          }}
        >
          {toast.actions.map((action, index) => (
            <button
              key={index}
              type="button"
              onClick={action.onClick}
              style={{
                fontSize: "0.85rem",
                fontWeight: 500,
                padding: "0.375rem 0.75rem",
                borderRadius: "4px",
                border: action.variant === "primary" ? "none" : "1px solid #ccc",
                backgroundColor: action.variant === "primary" ? colors.border : "white",
                color: action.variant === "primary" ? "white" : "#333",
                cursor: "pointer",
                transition: "opacity 0.2s",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.opacity = "0.8";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.opacity = "1";
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}

      {/* Inline styles for animations */}
      <style>{`
        @keyframes lumen-toast-slide-in {
          from {
            opacity: 0;
            transform: translateY(-10px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
        @keyframes lumen-spin {
          from {
            transform: rotate(0deg);
          }
          to {
            transform: rotate(360deg);
          }
        }
      `}</style>
    </div>
  );
}
