"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";

interface BackButtonProps {
  fallbackHref?: string;
  label?: string;
  className?: string;
}

/**
 * Universal top-left navigation back button styled for the Market Terminal header.
 * Navigates back in browser history when a previous entry exists, or falls back to `fallbackHref`.
 */
export function BackButton({
  fallbackHref = "/",
  label = "Go back",
  className = "",
}: BackButtonProps) {
  const router = useRouter();

  const handleBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
      return;
    }
    router.push(fallbackHref);
  };

  return (
    <button
      type="button"
      onClick={handleBack}
      aria-label={label}
      title={label}
      className={`btn-press w-8 h-8 rounded border border-outline-variant bg-surface-low hover:bg-surface-container text-on-surface-variant hover:text-on-surface flex items-center justify-center shrink-0 ${className}`}
    >
      <ArrowLeft size={16} aria-hidden="true" />
    </button>
  );
}
