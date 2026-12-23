"use client";

import { useCallback, useEffect, useRef } from "react";

export interface UseRealtimeRefreshOptions {
  /** Delay used to coalesce bursts of postgres_changes events. Defaults to 220ms. */
  debounceMs?: number;
  /** Delay before retrying when deferred due to an active mutation or drag gesture. Defaults to 250ms. */
  retryDelayMs?: number;
  /** Optional predicate returning true while a local drag or multi-step mutation is active. */
  shouldDefer?: () => boolean;
  /** Toggle listener and scheduling behavior. Defaults to true. */
  enabled?: boolean;
}

/**
 * Provides a debounced, in-flight-coalesced silent refresh scheduler that also
 * resyncs automatically when the browser tab wakes up (`visibilitychange`) or
 * regains connectivity (`online`).
 */
export function useRealtimeRefresh(
  onRefresh: (opts: { silent: boolean }) => Promise<void> | void,
  options?: UseRealtimeRefreshOptions
): {
  scheduleRefresh: (immediate?: boolean) => void;
  cancelPendingRefresh: () => void;
} {
  const debounceMs = options?.debounceMs ?? 220;
  const retryDelayMs = options?.retryDelayMs ?? 250;
  const enabled = options?.enabled ?? true;
  const shouldDefer = options?.shouldDefer;

  const onRefreshRef = useRef(onRefresh);
  const shouldDeferRef = useRef(shouldDefer);
  const enabledRef = useRef(enabled);
  const debounceMsRef = useRef(debounceMs);
  const retryDelayMsRef = useRef(retryDelayMs);

  const timerRef = useRef<number | null>(null);
  const inFlightRef = useRef(false);
  const rerunQueuedRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    shouldDeferRef.current = shouldDefer;
  }, [shouldDefer]);

  useEffect(() => {
    enabledRef.current = enabled;
    debounceMsRef.current = debounceMs;
    retryDelayMsRef.current = retryDelayMs;
  }, [enabled, debounceMs, retryDelayMs]);

  const cancelPendingRefresh = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    rerunQueuedRef.current = false;
  }, []);

  const scheduleRefresh = useCallback((immediate = false) => {
    if (!enabledRef.current || !mountedRef.current) return;

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    const queue = (delayMs: number) => {
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (!mountedRef.current || !enabledRef.current) return;

        if (shouldDeferRef.current?.()) {
          queue(retryDelayMsRef.current);
          return;
        }

        if (inFlightRef.current) {
          rerunQueuedRef.current = true;
          return;
        }

        inFlightRef.current = true;
        Promise.resolve()
          .then(() => onRefreshRef.current({ silent: true }))
          .catch(() => {
            // Errors are handled inside onRefresh; swallow here to keep queue healthy.
          })
          .finally(() => {
            inFlightRef.current = false;
            if (rerunQueuedRef.current && mountedRef.current && enabledRef.current) {
              rerunQueuedRef.current = false;
              queue(debounceMsRef.current);
            }
          });
      }, delayMs);
    };

    queue(immediate ? 0 : debounceMsRef.current);
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && enabledRef.current) {
        scheduleRefresh(false);
      }
    };

    const handleOnline = () => {
      if (enabledRef.current) {
        scheduleRefresh(false);
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", handleOnline);

    return () => {
      mountedRef.current = false;
      cancelPendingRefresh();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", handleOnline);
    };
  }, [cancelPendingRefresh, scheduleRefresh]);

  return { scheduleRefresh, cancelPendingRefresh };
}
