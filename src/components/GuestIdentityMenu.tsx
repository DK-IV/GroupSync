"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatAppError } from "@/utils/errorMessages";
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  ChevronDown,
  Lock,
  UserCheck,
  UserPlus,
  X,
} from "lucide-react";

interface GuestIdentityMenuProps {
  guestName: string;
  hasPin: boolean;
  onUpdateProfile: (newName: string, newPin: string | null, clearPin: boolean) => Promise<void>;
  onSwitchGuest: () => Promise<void>;
  onUpgradeAccount: () => void;
}

/**
 * Top-bar identity pill and animated Market Terminal popover for anonymous guests.
 * Allows renaming, managing an optional 4-digit passcode, switching guest identity,
 * or upgrading to a persistent GroupSync/Google account.
 */
export function GuestIdentityMenu({
  guestName,
  hasPin,
  onUpdateProfile,
  onSwitchGuest,
  onUpgradeAccount,
}: GuestIdentityMenuProps) {
  const [menuState, setMenuState] = useState<"closed" | "open" | "closing">("closed");
  const closeTimerRef = useRef<number | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const [nameDraft, setNameDraft] = useState(guestName);
  const [pinDraft, setPinDraft] = useState("");
  const [clearPin, setClearPin] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [switching, setSwitching] = useState(false);

  const isOpen = menuState === "open";
  const isMounted = menuState !== "closed";
  const isClosing = menuState === "closing";

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const openMenu = useCallback(() => {
    clearCloseTimer();
    setNameDraft(guestName);
    setPinDraft("");
    setClearPin(false);
    setFormError(null);
    setMenuState("open");
  }, [clearCloseTimer, guestName]);

  const closeMenu = useCallback(() => {
    clearCloseTimer();
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      setMenuState("closed");
      return;
    }
    setMenuState("closing");
    closeTimerRef.current = window.setTimeout(() => {
      setMenuState("closed");
      closeTimerRef.current = null;
    }, 180);
  }, [clearCloseTimer]);

  const toggleMenu = useCallback(() => {
    if (menuState === "open") {
      closeMenu();
    } else {
      openMenu();
    }
  }, [menuState, closeMenu, openMenu]);

  useEffect(() => {
    return () => clearCloseTimer();
  }, [clearCloseTimer]);

  useEffect(() => {
    if (!isOpen) return;

    const focusTimer = window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 60);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeMenu();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, closeMenu]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedName = nameDraft.trim();
    if (!trimmedName) {
      setFormError("Display name cannot be empty.");
      return;
    }
    if (trimmedName.length > 60) {
      setFormError("Display name must be 60 characters or fewer.");
      return;
    }

    const cleanPin = pinDraft.trim();
    if (!clearPin && cleanPin !== "" && !/^\d{4}$/.test(cleanPin)) {
      setFormError("Passcode must be exactly 4 digits (or leave it blank).");
      return;
    }

    setSaving(true);
    try {
      await onUpdateProfile(trimmedName, cleanPin || null, clearPin);
      closeMenu();
    } catch (err: unknown) {
      setFormError(formatAppError(err, "Could not update guest settings."));
    } finally {
      setSaving(false);
    }
  };

  const handleSwitch = async () => {
    setFormError(null);
    setSwitching(true);
    try {
      await onSwitchGuest();
      closeMenu();
    } catch (err: unknown) {
      setFormError(formatAppError(err, "Could not switch guest session."));
    } finally {
      setSwitching(false);
    }
  };

  const handleUpgrade = () => {
    closeMenu();
    onUpgradeAccount();
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={toggleMenu}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        title="Guest identity & session options"
        className="relative z-40 btn-press inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-low text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-container"
      >
        <UserCheck size={14} className="text-primary shrink-0" aria-hidden="true" />
        <span className="max-w-[110px] sm:max-w-[150px] truncate">
          Guest: {guestName || "Guest"}
        </span>
        {hasPin && (
          <Lock
            size={12}
            className="text-status-open shrink-0"
            aria-label="Passcode protected"
          />
        )}
        <ChevronDown
          size={14}
          aria-hidden="true"
          className={`text-on-surface-variant shrink-0 transition-transform duration-200 ${
            isOpen ? "rotate-180" : ""
          }`}
        />
      </button>

      {isMounted && (
        <>
          <div
            aria-hidden="true"
            onClick={closeMenu}
            className={`fixed inset-0 z-30 bg-black/20 ${
              isClosing ? "animate-backdrop-exit pointer-events-none" : "animate-backdrop-enter"
            }`}
          />
          <section
            role="dialog"
            aria-label="Guest session settings"
            className={`fixed left-4 right-4 top-20 sm:absolute sm:left-auto sm:right-0 sm:top-[calc(100%+10px)] z-40 w-auto sm:w-[320px] max-h-[calc(100dvh-6rem)] overflow-y-auto bg-surface-lowest border border-outline-variant rounded-md shadow-2xl p-gutter-lg flex flex-col gap-gutter-md ${
              isClosing ? "animate-dropdown-exit pointer-events-none" : "animate-dropdown-enter"
            }`}
          >
            <div className="flex items-start justify-between gap-gutter-sm">
              <div className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-on-surface-variant">
                  ACTIVE GUEST SESSION
                </span>
                <div className="flex items-center gap-gutter-xs">
                  <span
                    className={`inline-flex items-center gap-gutter-xs px-gutter-sm py-0.5 rounded-sm font-mono text-mono-sm ${
                      hasPin
                        ? "bg-status-open-container text-on-status-open-container"
                        : "bg-surface-container text-on-surface-variant"
                    }`}
                  >
                    {hasPin && <Lock size={10} aria-hidden="true" />}
                    {hasPin ? "PIN PROTECTED" : "NAME-ONLY"}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={closeMenu}
                aria-label="Close guest settings menu"
                className="btn-press p-1 rounded text-on-surface-variant hover:text-on-surface hover:bg-surface-container"
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>

            {formError && (
              <div
                role="alert"
                className="rounded border border-status-busy bg-status-busy-container text-on-status-busy-container px-gutter-md py-gutter-xs font-body text-body-sm flex items-start gap-gutter-xs"
              >
                <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSave} className="flex flex-col gap-gutter-sm">
              <div className="flex flex-col gap-gutter-xs">
                <label
                  htmlFor="guest-menu-name"
                  className="font-label text-label-sm text-on-surface"
                >
                  Display Name
                </label>
                <input
                  ref={nameInputRef}
                  id="guest-menu-name"
                  type="text"
                  required
                  maxLength={60}
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-xs font-body text-body-md text-on-surface"
                />
              </div>

              <div className="flex flex-col gap-gutter-xs">
                <label
                  htmlFor="guest-menu-pin"
                  className="font-label text-label-sm text-on-surface"
                >
                  4-Digit Passcode (Optional)
                </label>
                <input
                  id="guest-menu-pin"
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={4}
                  disabled={clearPin}
                  placeholder={hasPin ? "Enter new 4 digits (blank keeps PIN)" : "Set 4-digit PIN"}
                  value={pinDraft}
                  onChange={(e) => setPinDraft(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  className="w-full rounded border border-outline-variant bg-surface-low px-gutter-md py-gutter-xs font-mono text-mono-md text-on-surface disabled:opacity-50"
                />
              </div>

              {hasPin && (
                <label className="inline-flex items-center gap-gutter-xs font-body text-body-sm text-on-surface-variant cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={clearPin}
                    onChange={(e) => {
                      setClearPin(e.target.checked);
                      if (e.target.checked) setPinDraft("");
                    }}
                    className="rounded border-outline-variant"
                  />
                  <span>Remove passcode (allow instant name login)</span>
                </label>
              )}

              <button
                type="submit"
                disabled={saving || switching}
                className="btn-press w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60"
              >
                <Check size={14} aria-hidden="true" />
                <span>{saving ? "Saving..." : "Save Name & Passcode"}</span>
              </button>
            </form>

            <div className="pt-gutter-sm border-t border-outline-variant flex flex-col gap-gutter-xs">
              <button
                type="button"
                disabled={saving || switching}
                onClick={handleSwitch}
                className="btn-press w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-low text-on-surface border border-outline-variant font-label text-label-lg hover:bg-surface-container disabled:opacity-60"
              >
                <ArrowLeftRight size={14} aria-hidden="true" />
                <span>{switching ? "Switching..." : "Switch Guest"}</span>
              </button>

              <button
                type="button"
                onClick={handleUpgrade}
                className="btn-press w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-surface-lowest text-primary border border-outline-variant font-label text-label-lg hover:bg-surface-low"
              >
                <UserPlus size={14} aria-hidden="true" />
                <span>Upgrade to Account</span>
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
