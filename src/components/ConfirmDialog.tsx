"use client";

import { useEffect } from "react";
import { AlertTriangle, HelpCircle, X } from "lucide-react";

export function ConfirmDialog({
  open,
  title,
  description,
  kicker = "CONFIRM ACTION",
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  variant = "primary",
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  kicker?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "danger" | "primary";
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !loading) onCancel();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, loading, onCancel]);

  if (!open) return null;

  const isDanger = variant === "danger";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-gutter-lg animate-backdrop-enter"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onCancel();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        className="animate-dialog-enter bg-surface-lowest border border-outline-variant rounded-md p-gutter-lg w-full max-w-md max-h-[90dvh] overflow-y-auto shadow-lg flex flex-col gap-gutter-md"
      >
        <header className="flex items-start justify-between gap-gutter-sm pb-gutter-sm border-b border-outline-variant">
          <div className="flex items-center gap-gutter-sm">
            <div
              className={`w-9 h-9 rounded flex items-center justify-center shrink-0 ${
                isDanger
                  ? "bg-status-busy-container text-on-status-busy-container"
                  : "bg-secondary-container text-on-secondary-container"
              }`}
            >
              {isDanger ? (
                <AlertTriangle size={18} aria-hidden="true" />
              ) : (
                <HelpCircle size={18} aria-hidden="true" />
              )}
            </div>
            <div>
              <span className="font-mono text-mono-sm text-on-surface-variant uppercase">
                {kicker}
              </span>
              <h2
                id="confirm-dialog-title"
                className="font-headline text-headline-md text-on-surface"
              >
                {title}
              </h2>
            </div>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            aria-label="Close dialog"
            className="w-9 h-9 sm:w-8 sm:h-8 rounded border border-outline-variant text-on-surface-variant flex items-center justify-center hover:bg-surface-low disabled:opacity-50"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </header>

        <p className="font-body text-body-md text-on-surface-variant leading-relaxed">
          {description}
        </p>

        <footer className="flex items-center justify-end gap-gutter-xs pt-gutter-xs">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="btn-press px-gutter-md py-gutter-xs rounded bg-surface-lowest border border-outline-variant font-label text-label-lg text-on-surface hover:bg-surface-low disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={`btn-press px-gutter-lg py-gutter-xs rounded font-label text-label-lg hover:opacity-90 disabled:opacity-60 ${
              isDanger
                ? "bg-status-busy text-on-status-busy"
                : "bg-primary text-on-primary"
            }`}
          >
            {loading ? "Processing..." : confirmLabel}
          </button>
        </footer>
      </section>
    </div>
  );
}
