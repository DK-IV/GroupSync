"use client";

import React, { createContext, useCallback, useContext, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Info, AlertTriangle, X } from "lucide-react";

export type ToastVariant = "success" | "error" | "warning" | "info";

export type ToastOptions = {
  title: string;
  description?: string;
  variant?: ToastVariant;
  code?: string;
  action?: {
    label: string;
    onClick: () => void;
  };
  durationMs?: number;
};

type ToastItem = ToastOptions & {
  id: string;
  variant: ToastVariant;
};

type ToastContextValue = {
  toast: (options: ToastOptions) => void;
  dismissToast: (id: string) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const dismissToast = useCallback((id: string) => {
    if (timersRef.current[id]) {
      clearTimeout(timersRef.current[id]);
      delete timersRef.current[id];
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (options: ToastOptions) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const variant: ToastVariant = options.variant || "info";
      const durationMs = options.durationMs ?? (variant === "error" ? 6500 : 4200);

      setToasts((prev) => [...prev.slice(-3), { ...options, id, variant }]);

      if (durationMs > 0) {
        timersRef.current[id] = setTimeout(() => {
          dismissToast(id);
        }, durationMs);
      }
    },
    [dismissToast]
  );

  return (
    <ToastContext.Provider value={{ toast, dismissToast }}>
      {children}

      {/* Market Terminal Toast Stack */}
      <div
        aria-live="polite"
        aria-label="Notifications"
        className="fixed top-20 right-5 z-[60] flex flex-col gap-gutter-sm w-[calc(100vw-2.5rem)] max-w-sm pointer-events-none"
      >
        {toasts.map((item) => {
          const styles: Record<
            ToastVariant,
            {
              border: string;
              badge: string;
              label: string;
              icon: React.ReactNode;
            }
          > = {
            error: {
              border: "border-status-busy",
              badge: "bg-status-busy-container text-on-status-busy-container",
              label: item.code || "ERROR",
              icon: <AlertCircle size={17} className="text-status-busy shrink-0 mt-0.5" />,
            },
            success: {
              border: "border-status-open",
              badge: "bg-status-open-container text-on-status-open-container",
              label: item.code || "SUCCESS",
              icon: <CheckCircle2 size={17} className="text-status-open shrink-0 mt-0.5" />,
            },
            warning: {
              border: "border-status-negotiable",
              badge: "bg-status-negotiable-container text-on-status-negotiable-container",
              label: item.code || "NOTICE",
              icon: (
                <AlertTriangle size={17} className="text-status-negotiable shrink-0 mt-0.5" />
              ),
            },
            info: {
              border: "border-outline-variant",
              badge: "bg-secondary-container text-on-secondary-container",
              label: item.code || "INFO",
              icon: <Info size={17} className="text-primary shrink-0 mt-0.5" />,
            },
          };

          const style = styles[item.variant];

          return (
            <div
              key={item.id}
              role={item.variant === "error" || item.variant === "warning" ? "alert" : "status"}
              className={`pointer-events-auto animate-toast-enter bg-surface-lowest border ${style.border} rounded-md p-gutter-md shadow-md flex items-start justify-between gap-gutter-sm`}
            >
              <div className="flex items-start gap-gutter-sm min-w-0">
                {style.icon}
                <div className="flex flex-col gap-gutter-xs min-w-0">
                  <div className="flex flex-wrap items-center gap-gutter-xs">
                    <span className="font-title text-title-sm text-on-surface">{item.title}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-sm font-mono text-mono-sm uppercase ${style.badge}`}
                    >
                      {style.label}
                    </span>
                  </div>
                  {item.description && (
                    <p className="font-body text-body-sm text-on-surface-variant break-words">
                      {item.description}
                    </p>
                  )}
                  {item.action && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          item.action?.onClick();
                          dismissToast(item.id);
                        }}
                        className="btn-press px-gutter-sm py-gutter-xs rounded-sm border border-outline-variant bg-surface-low hover:bg-surface-container font-label text-label-sm text-on-surface"
                      >
                        {item.action.label}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => dismissToast(item.id)}
                aria-label="Dismiss notification"
                className="w-7 h-7 rounded border border-outline-variant text-on-surface-variant flex items-center justify-center hover:bg-surface-low shrink-0"
              >
                <X size={13} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return ctx;
}
