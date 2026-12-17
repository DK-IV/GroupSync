import { NextResponse } from "next/server";
import {
  discoverIcloudCalendars,
  fetchIcloudCalendarEvents,
  IcloudCaldavError,
  isAllowedIcloudUrl,
  type IcloudCalendarMeta,
} from "@/utils/icloudCaldav";

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 15;

const ipRequestLog = new Map<string, number[]>();

function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;

  if (ipRequestLog.size > 500) {
    for (const [key, timestamps] of ipRequestLog.entries()) {
      const active = timestamps.filter((ts) => ts > windowStart);
      if (active.length === 0) ipRequestLog.delete(key);
      else ipRequestLog.set(key, active);
    }
  }

  const recent = (ipRequestLog.get(ip) || []).filter((ts) => ts > windowStart);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = recent[0] ?? now;
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000)
    );
    ipRequestLog.set(ip, recent);
    return { allowed: false, retryAfterSec };
  }

  recent.push(now);
  ipRequestLog.set(ip, recent);
  return { allowed: true, retryAfterSec: 0 };
}

export async function POST(request: Request) {
  const rate = checkRateLimit(getClientIp(request));
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many iCloud sync requests. Please wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
    );
  }

  let body: {
    action?: "connect" | "list" | "events";
    appleId?: string;
    appPassword?: string;
    calendarUrls?: string[];
    calendars?: IcloudCalendarMeta[];
    startIso?: string;
    endIso?: string;
    timeZone?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const action = body.action || "connect";
  const appleId = typeof body.appleId === "string" ? body.appleId.trim() : "";
  const appPassword = typeof body.appPassword === "string" ? body.appPassword.trim() : "";

  if (!appleId || appleId.length > 320 || !appleId.includes("@")) {
    return NextResponse.json(
      { error: "Please enter a valid Apple ID email address." },
      { status: 400 }
    );
  }

  if (!appPassword || appPassword.length < 8 || appPassword.length > 64) {
    return NextResponse.json(
      {
        error:
          "Please enter a valid Apple App-Specific Password (e.g. xxxx-xxxx-xxxx-xxxx).",
      },
      { status: 400 }
    );
  }

  const startIso =
    typeof body.startIso === "string" && !Number.isNaN(Date.parse(body.startIso))
      ? body.startIso
      : new Date().toISOString();
  const endIso =
    typeof body.endIso === "string" && !Number.isNaN(Date.parse(body.endIso))
      ? body.endIso
      : new Date(Date.now() + 7 * 86400000).toISOString();
  const fallbackTimeZone =
    typeof body.timeZone === "string" ? body.timeZone.trim() : undefined;

  try {
    if (action === "list") {
      const calendars = await discoverIcloudCalendars(appleId, appPassword);
      return NextResponse.json({ calendars }, { headers: { "Cache-Control": "no-store" } });
    }

    if (action === "events") {
      let targetCalendars: IcloudCalendarMeta[] = [];
      if (Array.isArray(body.calendars) && body.calendars.length > 0) {
        targetCalendars = body.calendars.filter(
          (c) =>
            c &&
            typeof c.id === "string" &&
            isAllowedIcloudUrl(c.id) &&
            typeof c.summary === "string"
        );
      } else if (Array.isArray(body.calendarUrls) && body.calendarUrls.length > 0) {
        targetCalendars = body.calendarUrls
          .filter((u): u is string => typeof u === "string" && isAllowedIcloudUrl(u))
          .map((u) => ({ id: u, summary: "iCloud Calendar" }));
      }

      if (targetCalendars.length === 0) {
        return NextResponse.json({ events: [] }, { headers: { "Cache-Control": "no-store" } });
      }

      const events = await fetchIcloudCalendarEvents(
        appleId,
        appPassword,
        targetCalendars,
        startIso,
        endIso,
        fallbackTimeZone
      );
      return NextResponse.json({ events }, { headers: { "Cache-Control": "no-store" } });
    }

    // Default "connect": discover calendars and fetch events for all discovered calendars
    const calendars = await discoverIcloudCalendars(appleId, appPassword);
    const events =
      calendars.length > 0
        ? await fetchIcloudCalendarEvents(
            appleId,
            appPassword,
            calendars,
            startIso,
            endIso,
            fallbackTimeZone
          )
        : [];

    return NextResponse.json(
      { calendars, events },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: unknown) {
    if (err instanceof IcloudCaldavError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { error: "Unable to communicate with iCloud CalDAV right now." },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}
