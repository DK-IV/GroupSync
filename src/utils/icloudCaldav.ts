import { parseIcsEvents, type ParsedIcsEvent } from "@/utils/icsCalendar";

export type IcloudCalendarMeta = {
  id: string;
  summary: string;
  primary?: boolean;
  backgroundColor?: string;
};

export class IcloudCaldavError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 502, code = "ICLOUD_CALDAV_ERROR") {
    super(message);
    this.name = "IcloudCaldavError";
    this.status = status;
    this.code = code;
  }
}

const REQUEST_TIMEOUT_MS = 12_000;
const MAX_REDIRECTS = 3;
const MAX_CALENDARS_PER_FETCH = 15;
const USER_AGENT = "GroupSync/1.0 (+https://groupsync.app)";

export function isAllowedIcloudUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === "caldav.icloud.com" ||
      /^p\d+-caldav\.icloud\.com$/.test(host) ||
      host.endsWith(".icloud.com")
    );
  } catch {
    return false;
  }
}

function buildBasicAuthHeader(appleId: string, appPassword: string): string {
  const credentials = `${appleId.trim()}:${appPassword.trim()}`;
  return `Basic ${Buffer.from(credentials, "utf8").toString("base64")}`;
}

function resolveIcloudHref(href: string, baseUrl: string): string | null {
  const trimmed = decodeXmlEntities(href.trim());
  if (!trimmed) return null;
  try {
    const resolved = new URL(trimmed, baseUrl).toString();
    return isAllowedIcloudUrl(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&amp;/g, "&");
}

function normalizeAppleHexColor(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{8}$/.test(trimmed)) return trimmed.slice(0, 7);
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) return trimmed;
  return undefined;
}

async function davRequest(
  url: string,
  options: {
    method: "PROPFIND" | "REPORT";
    depth: "0" | "1";
    authHeader: string;
    body: string;
  }
): Promise<{ finalUrl: string; status: number; text: string }> {
  let currentUrl = url;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isAllowedIcloudUrl(currentUrl)) {
      throw new IcloudCaldavError(
        "Blocked non-iCloud CalDAV endpoint.",
        400,
        "INVALID_ICLOUD_HOST"
      );
    }

    const res = await fetch(currentUrl, {
      method: options.method,
      headers: {
        Authorization: options.authHeader,
        Depth: options.depth,
        "Content-Type": "application/xml; charset=utf-8",
        Accept: "application/xml, text/xml",
        "User-Agent": USER_AGENT,
      },
      body: options.body,
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location || hop === MAX_REDIRECTS) {
        throw new IcloudCaldavError(
          "Too many redirects from iCloud CalDAV.",
          502,
          "ICLOUD_REDIRECT_ERROR"
        );
      }
      const nextUrl = resolveIcloudHref(location, currentUrl);
      if (!nextUrl) {
        throw new IcloudCaldavError(
          "Redirected to an untrusted host outside iCloud.",
          400,
          "INVALID_ICLOUD_HOST"
        );
      }
      currentUrl = nextUrl;
      continue;
    }

    if (res.status === 401 || res.status === 403) {
      throw new IcloudCaldavError(
        "Apple rejected the credentials. Make sure you are using your Apple ID email and a 16-character App-Specific Password from account.apple.com (not your regular Apple password).",
        401,
        "ICLOUD_AUTH_FAILED"
      );
    }

    const text = await res.text();
    return { finalUrl: currentUrl, status: res.status, text };
  }

  throw new IcloudCaldavError("iCloud CalDAV request failed.", 502);
}

function extractFirstTagText(xml: string, localTagName: string): string | undefined {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localTagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localTagName}>`,
    "i"
  );
  const m = regex.exec(xml);
  return m?.[1];
}

function extractHrefInsideTag(xml: string, containerTagName: string): string | undefined {
  const inner = extractFirstTagText(xml, containerTagName);
  if (!inner) return undefined;
  return extractFirstTagText(inner, "href")?.trim();
}

function formatCaldavUtcRange(iso: string): string {
  const d = new Date(iso);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const h = String(d.getUTCHours()).padStart(2, "0");
  const min = String(d.getUTCMinutes()).padStart(2, "0");
  const s = String(d.getUTCSeconds()).padStart(2, "0");
  return `${y}${m}${day}T${h}${min}${s}Z`;
}

export async function discoverIcloudCalendars(
  appleId: string,
  appPassword: string
): Promise<IcloudCalendarMeta[]> {
  const authHeader = buildBasicAuthHeader(appleId, appPassword);

  // Step 1: Discover current-user-principal
  const principalXml = `<?xml version="1.0" encoding="utf-8" ?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:current-user-principal />
  </d:prop>
</d:propfind>`;

  const step1 = await davRequest("https://caldav.icloud.com/", {
    method: "PROPFIND",
    depth: "0",
    authHeader,
    body: principalXml,
  });

  if (step1.status < 200 || step1.status >= 300) {
    throw new IcloudCaldavError(
      `iCloud principal discovery returned HTTP ${step1.status}.`,
      502
    );
  }

  const principalHref = extractHrefInsideTag(step1.text, "current-user-principal");
  const principalUrl = principalHref
    ? resolveIcloudHref(principalHref, step1.finalUrl)
    : null;
  if (!principalUrl) {
    throw new IcloudCaldavError(
      "Could not locate your iCloud CalDAV principal URL.",
      502,
      "ICLOUD_PRINCIPAL_NOT_FOUND"
    );
  }

  // Step 2: Discover calendar-home-set
  const homeSetXml = `<?xml version="1.0" encoding="utf-8" ?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <c:calendar-home-set />
  </d:prop>
</d:propfind>`;

  const step2 = await davRequest(principalUrl, {
    method: "PROPFIND",
    depth: "0",
    authHeader,
    body: homeSetXml,
  });

  if (step2.status < 200 || step2.status >= 300) {
    throw new IcloudCaldavError(
      `iCloud calendar home discovery returned HTTP ${step2.status}.`,
      502
    );
  }

  const homeHref = extractHrefInsideTag(step2.text, "calendar-home-set");
  const homeUrl = homeHref ? resolveIcloudHref(homeHref, step2.finalUrl) : null;
  if (!homeUrl) {
    throw new IcloudCaldavError(
      "Could not locate your iCloud calendar home.",
      502,
      "ICLOUD_HOME_NOT_FOUND"
    );
  }

  // Step 3: List all calendars in calendar-home-set
  const listXml = `<?xml version="1.0" encoding="utf-8" ?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:x="http://apple.com/ns/ical/">
  <d:prop>
    <d:resourcetype />
    <d:displayname />
    <x:calendar-color />
    <c:supported-calendar-component-set />
  </d:prop>
</d:propfind>`;

  const step3 = await davRequest(homeUrl, {
    method: "PROPFIND",
    depth: "1",
    authHeader,
    body: listXml,
  });

  if (step3.status < 200 || step3.status >= 300) {
    throw new IcloudCaldavError(
      `iCloud calendar list returned HTTP ${step3.status}.`,
      502
    );
  }

  const responseBlocks =
    step3.text.match(
      /<(?:[a-zA-Z0-9_-]+:)?response\b[^>]*>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?response>/gi
    ) || [];

  const calendars: IcloudCalendarMeta[] = [];
  const seenUrls = new Set<string>();

  for (const block of responseBlocks) {
    const resourceType = extractFirstTagText(block, "resourcetype") || "";
    const isCalendar = /<(?:[a-zA-Z0-9_-]+:)?calendar\b/i.test(resourceType);
    const isInboxOrOutbox = /schedule-(?:inbox|outbox)|notification/i.test(resourceType);
    if (!isCalendar || isInboxOrOutbox) continue;

    // Exclude Reminders / VTODO-only collections
    const compSet = extractFirstTagText(block, "supported-calendar-component-set");
    if (compSet && !/name=["']VEVENT["']/i.test(compSet)) {
      continue;
    }

    const rawHref = extractFirstTagText(block, "href");
    const calUrl = rawHref ? resolveIcloudHref(rawHref, step3.finalUrl) : null;
    if (!calUrl || seenUrls.has(calUrl)) continue;
    seenUrls.add(calUrl);

    const rawName = extractFirstTagText(block, "displayname");
    const summary = rawName ? decodeXmlEntities(rawName).trim() : "iCloud Calendar";
    const rawColor = extractFirstTagText(block, "calendar-color");
    const backgroundColor = normalizeAppleHexColor(
      rawColor ? decodeXmlEntities(rawColor) : undefined
    );

    calendars.push({
      id: calUrl,
      summary: summary || "iCloud Calendar",
      backgroundColor,
    });
  }

  calendars.sort((a, b) => a.summary.localeCompare(b.summary));
  if (calendars.length > 0) {
    const homeIdx = calendars.findIndex((c) => /^home|personal|calendar$/i.test(c.summary));
    const primaryIdx = homeIdx >= 0 ? homeIdx : 0;
    calendars[primaryIdx] = { ...calendars[primaryIdx], primary: true };
    if (primaryIdx > 0) {
      const [primaryItem] = calendars.splice(primaryIdx, 1);
      calendars.unshift(primaryItem);
    }
  }

  return calendars;
}

export async function fetchIcloudCalendarEvents(
  appleId: string,
  appPassword: string,
  calendars: IcloudCalendarMeta[],
  startIso: string,
  endIso: string,
  fallbackTimeZone?: string
): Promise<ParsedIcsEvent[]> {
  const authHeader = buildBasicAuthHeader(appleId, appPassword);
  const startUtc = formatCaldavUtcRange(startIso);
  const endUtc = formatCaldavUtcRange(endIso);
  const targetCalendars = calendars
    .filter((c) => isAllowedIcloudUrl(c.id))
    .slice(0, MAX_CALENDARS_PER_FETCH);

  const buildReportBody = (withExpand: boolean) => `<?xml version="1.0" encoding="utf-8" ?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:getetag />
    <c:calendar-data>${
      withExpand ? `<c:expand start="${startUtc}" end="${endUtc}"/>` : ""
    }</c:calendar-data>
  </d:prop>
  <c:filter>
    <c:comp-filter name="VCALENDAR">
      <c:comp-filter name="VEVENT">
        <c:time-range start="${startUtc}" end="${endUtc}"/>
      </c:comp-filter>
    </c:comp-filter>
  </c:filter>
</c:calendar-query>`;

  const allEvents: ParsedIcsEvent[] = [];

  await Promise.all(
    targetCalendars.map(async (cal) => {
      let res = await davRequest(cal.id, {
        method: "REPORT",
        depth: "1",
        authHeader,
        body: buildReportBody(true),
      });

      if (res.status < 200 || res.status >= 300) {
        // Fallback without <c:expand> in case server rejects expand on specific events
        res = await davRequest(cal.id, {
          method: "REPORT",
          depth: "1",
          authHeader,
          body: buildReportBody(false),
        });
      }

      if (res.status < 200 || res.status >= 300) {
        return;
      }

      const calDataRegex =
        /<(?:[a-zA-Z0-9_-]+:)?calendar-data\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?calendar-data>/gi;
      let match: RegExpExecArray | null;
      while ((match = calDataRegex.exec(res.text)) !== null) {
        const icsPayload = decodeXmlEntities(match[1]);
        if (!icsPayload.includes("BEGIN:VEVENT")) continue;
        const parsed = parseIcsEvents(icsPayload, {
          rangeStartIso: startIso,
          rangeEndIso: endIso,
          fallbackTimeZone,
          calendarId: cal.id,
          calendarName: cal.summary,
          calendarColor: cal.backgroundColor,
        });
        allEvents.push(...parsed.events);
      }
    })
  );

  // Deduplicate exact same event IDs if server returned duplicates
  const seenIds = new Set<string>();
  const unique: ParsedIcsEvent[] = [];
  for (const ev of allEvents) {
    if (seenIds.has(ev.id)) continue;
    seenIds.add(ev.id);
    unique.push(ev);
  }
  unique.sort((a, b) => a.startIso.localeCompare(b.startIso));
  return unique;
}
