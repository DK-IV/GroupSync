import { NextResponse } from "next/server";
import { parseIcsEvents } from "@/utils/icsCalendar";
import { isPrivateOrReservedHost } from "@/utils/urlSafety";

const MAX_URL_LENGTH = 2048;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_REDIRECTS = 3;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 20;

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

function normalizeFeedUrl(raw: string): URL | null {
  let candidate = raw.trim();
  if (/^webcals?:\/\//i.test(candidate)) {
    candidate = candidate.replace(/^webcals?:\/\//i, "https://");
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username || parsed.password || isPrivateOrReservedHost(parsed.hostname)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function readResponseTextWithLimit(res: Response, maxBytes: number): Promise<string> {
  const contentLen = Number(res.headers.get("content-length") || 0);
  if (contentLen > maxBytes) {
    throw new Error("ICS_TOO_LARGE");
  }
  const reader = res.body?.getReader();
  if (!reader) {
    const text = await res.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error("ICS_TOO_LARGE");
    }
    return text;
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("ICS_TOO_LARGE");
      }
      chunks.push(value);
    }
  }
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
}

export async function POST(request: Request) {
  const rate = checkRateLimit(getClientIp(request));
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many calendar feed requests. Please wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
    );
  }

  let body: {
    url?: string;
    startIso?: string;
    endIso?: string;
    timeZone?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const rawUrl = typeof body.url === "string" ? body.url.trim() : "";
  if (!rawUrl || rawUrl.length > MAX_URL_LENGTH) {
    return NextResponse.json(
      { error: "Please provide a valid calendar feed URL (up to 2048 characters)." },
      { status: 400 }
    );
  }

  const parsedInitial = normalizeFeedUrl(rawUrl);
  if (!parsedInitial) {
    return NextResponse.json(
      { error: "Unsupported or private calendar URL. Use an https:// or webcal:// link." },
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
      : new Date(Date.now() + 14 * 86400000).toISOString();
  const fallbackTimeZone =
    typeof body.timeZone === "string" ? body.timeZone.trim() : undefined;

  try {
    let currentUrl = parsedInitial.toString();
    let finalResponse: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await fetch(currentUrl, {
        method: "GET",
        headers: {
          Accept: "text/calendar, text/plain, */*",
          "User-Agent": "GroupSync/1.0 (+https://groupsync.app)",
        },
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc || hop === MAX_REDIRECTS) {
          return NextResponse.json(
            { error: "Calendar feed redirected too many times." },
            { status: 502 }
          );
        }
        let nextResolved: string;
        try {
          nextResolved = new URL(loc, currentUrl).toString();
        } catch {
          return NextResponse.json({ error: "Invalid redirect target." }, { status: 400 });
        }
        const safeNext = normalizeFeedUrl(nextResolved);
        if (!safeNext) {
          return NextResponse.json(
            { error: "Calendar feed redirected to an invalid or private host." },
            { status: 400 }
          );
        }
        currentUrl = safeNext.toString();
        continue;
      }

      finalResponse = res;
      break;
    }

    if (!finalResponse || !finalResponse.ok) {
      const status = finalResponse?.status ?? 502;
      return NextResponse.json(
        {
          error:
            status === 401 || status === 403 || status === 404
              ? "Could not access that calendar feed URL. In Apple Calendar, make sure Public Calendar is enabled."
              : `Calendar feed returned HTTP ${status}.`,
        },
        { status: 502 }
      );
    }

    const icsText = await readResponseTextWithLimit(finalResponse, MAX_BODY_BYTES);
    if (!icsText.includes("BEGIN:VCALENDAR")) {
      return NextResponse.json(
        { error: "That URL did not return a valid iCalendar (.ics) feed." },
        { status: 400 }
      );
    }

    const parsed = parseIcsEvents(icsText, {
      rangeStartIso: startIso,
      rangeEndIso: endIso,
      fallbackTimeZone,
      calendarId: "ics-feed",
      calendarName: "Subscribed Calendar",
    });

    return NextResponse.json(
      {
        calendarName: parsed.calendarName || "Subscribed Calendar",
        events: parsed.events,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: unknown) {
    if (err instanceof Error && err.message === "ICS_TOO_LARGE") {
      return NextResponse.json(
        { error: "Calendar feed exceeds the 5 MB limit." },
        { status: 413 }
      );
    }
    return NextResponse.json(
      { error: "Unable to fetch the calendar feed. Check the URL and try again." },
      { status: 502 }
    );
  }
}
