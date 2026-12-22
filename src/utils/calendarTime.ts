export const MEMBER_COLORS = [
  "#0f7b4d",
  "#2563eb",
  "#7c3aed",
  "#d97706",
  "#db2777",
  "#0891b2",
  "#4f46e5",
  "#65a30d",
] as const;

export function getMemberColor(index: number): string {
  const safeIdx = Math.abs(Math.trunc(index)) % MEMBER_COLORS.length;
  return MEMBER_COLORS[safeIdx];
}

export const CURATED_TIMEZONES: Array<{ value: string; label: string }> = [
  { value: "UTC", label: "UTC" },
  { value: "America/New_York", label: "New York (ET)" },
  { value: "America/Chicago", label: "Chicago (CT)" },
  { value: "America/Denver", label: "Denver (MT)" },
  { value: "America/Los_Angeles", label: "Los Angeles (PT)" },
  { value: "Europe/London", label: "London (GMT/BST)" },
  { value: "Europe/Paris", label: "Paris (CET/CEST)" },
  { value: "Europe/Berlin", label: "Berlin (CET/CEST)" },
  { value: "Asia/Dubai", label: "Dubai (GST)" },
  { value: "Asia/Kolkata", label: "India (IST)" },
  { value: "Asia/Singapore", label: "Singapore (SGT)" },
  { value: "Asia/Tokyo", label: "Tokyo (JST)" },
  { value: "Australia/Sydney", label: "Sydney (AET)" },
  { value: "Pacific/Auckland", label: "Auckland (NZT)" },
];

function getDatePartsInTimeZone(
  ms: number,
  timeZone: string
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = dtf.formatToParts(new Date(ms));
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = parseInt(part.value, 10);
    }
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    second: map.second,
  };
}

export function getTimeZoneOffsetLabel(timeZone: string, refDate: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "shortOffset",
    }).formatToParts(refDate);
    const tzName = parts.find((p) => p.type === "timeZoneName")?.value;
    if (tzName) {
      if (tzName === "GMT" || tzName === "UTC") return "UTC";
      return tzName.replace(/^GMT/, "UTC");
    }
  } catch {
    // Fallback below
  }

  try {
    const utcMs = refDate.getTime();
    const localParts = getDatePartsInTimeZone(utcMs, timeZone);
    const localAsUtc = Date.UTC(
      localParts.year,
      localParts.month - 1,
      localParts.day,
      localParts.hour,
      localParts.minute,
      localParts.second
    );
    const diffMins = Math.round((localAsUtc - utcMs) / 60000);
    if (diffMins === 0) return "UTC";
    const sign = diffMins >= 0 ? "+" : "-";
    const absMins = Math.abs(diffMins);
    const h = Math.floor(absMins / 60);
    const m = absMins % 60;
    return m === 0 ? `UTC${sign}${h}` : `UTC${sign}${h}:${String(m).padStart(2, "0")}`;
  } catch {
    return "UTC";
  }
}

export function getTodayIsoInTimeZone(timeZone: string, refDate: Date = new Date()): string {
  try {
    const p = getDatePartsInTimeZone(refDate.getTime(), timeZone);
    return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(
      p.day
    ).padStart(2, "0")}`;
  } catch {
    const tz = refDate.getTimezoneOffset() * 60000;
    return new Date(refDate.getTime() - tz).toISOString().slice(0, 10);
  }
}

export function getCurrentHourInTimeZone(timeZone: string, refDate: Date = new Date()): number {
  try {
    return getDatePartsInTimeZone(refDate.getTime(), timeZone).hour;
  } catch {
    return refDate.getHours();
  }
}

export function zonedDateTimeToUtcMs(
  dateIso: string,
  minutesFromMidnight: number,
  timeZone: string
): number {
  const [year, month, day] = dateIso.split("-").map((v) => parseInt(v, 10));
  const extraDays = Math.floor(minutesFromMidnight / 1440);
  const minsInDay = ((minutesFromMidnight % 1440) + 1440) % 1440;
  const hour = Math.floor(minsInDay / 60);
  const minute = minsInDay % 60;

  const targetUtc = Date.UTC(year, month - 1, day + extraDays, hour, minute, 0, 0);

  try {
    // Pass 1: find timezone offset near targetUtc
    const p1 = getDatePartsInTimeZone(targetUtc, timeZone);
    const p1AsUtc = Date.UTC(p1.year, p1.month - 1, p1.day, p1.hour, p1.minute, p1.second);
    const offset1 = p1AsUtc - targetUtc;
    const candidate = targetUtc - offset1;

    // Pass 2: refine for DST boundaries
    const p2 = getDatePartsInTimeZone(candidate, timeZone);
    const p2AsUtc = Date.UTC(p2.year, p2.month - 1, p2.day, p2.hour, p2.minute, p2.second);
    const offset2 = p2AsUtc - candidate;
    return targetUtc - offset2;
  } catch {
    const fallback = new Date(year, month - 1, day + extraDays, hour, minute, 0, 0);
    return fallback.getTime();
  }
}

export function zonedDateTimeToUtcIso(
  dateIso: string,
  minutesFromMidnight: number,
  timeZone: string
): string {
  return new Date(zonedDateTimeToUtcMs(dateIso, minutesFromMidnight, timeZone)).toISOString();
}

export function getZonedDayBoundsMs(
  dateIso: string,
  timeZone: string
): { dayStartMs: number; dayEndMs: number } {
  return {
    dayStartMs: zonedDateTimeToUtcMs(dateIso, 0, timeZone),
    dayEndMs: zonedDateTimeToUtcMs(dateIso, 1440, timeZone),
  };
}

export type TimeFormat = "24h" | "12h";

export function formatMinutesOfDay(mins: number, format: TimeFormat = "24h"): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(mins)));
  const h24 = Math.floor(clamped / 60);
  const min = clamped % 60;
  if (format === "12h") {
    const hMod = h24 % 24;
    const suffix = hMod >= 12 ? "PM" : "AM";
    const h12 = hMod % 12 === 0 ? 12 : hMod % 12;
    return `${h12}:${String(min).padStart(2, "0")} ${suffix}`;
  }
  return `${String(h24).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export function formatHourLabel(hour24: number, format: TimeFormat = "24h"): string {
  const h = ((Math.trunc(hour24) % 24) + 24) % 24;
  if (format === "12h") {
    const suffix = h >= 12 ? "PM" : "AM";
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12} ${suffix}`;
  }
  return `${String(h).padStart(2, "0")}:00`;
}

export function formatHourFull(hour24: number, format: TimeFormat = "24h"): string {
  const h = ((Math.trunc(hour24) % 24) + 24) % 24;
  if (format === "12h") {
    const suffix = h >= 12 ? "PM" : "AM";
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:00 ${suffix}`;
  }
  return `${String(h).padStart(2, "0")}:00`;
}

export function formatTimeRange(
  startMins: number,
  endMins: number,
  format: TimeFormat = "24h"
): string {
  return `${formatMinutesOfDay(startMins, format)} – ${formatMinutesOfDay(endMins, format)}`;
}

export function formatSubmittedTimestamp(
  iso: string | null | undefined,
  timeZone?: string,
  format: TimeFormat = "12h"
): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";

  try {
    const tz = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const todayIso = getTodayIsoInTimeZone(tz);
    const dateIso = getTodayIsoInTimeZone(tz, d);
    const timeStr = d.toLocaleTimeString(undefined, {
      timeZone: tz,
      hour: format === "12h" ? "numeric" : "2-digit",
      minute: "2-digit",
      hour12: format === "12h",
    });
    if (dateIso === todayIso) {
      return `Today, ${timeStr}`;
    }
    const dateStr = d.toLocaleDateString(undefined, {
      timeZone: tz,
      month: "short",
      day: "numeric",
    });
    return `${dateStr}, ${timeStr}`;
  } catch {
    return d.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: format === "12h" ? "numeric" : "2-digit",
      minute: "2-digit",
      hour12: format === "12h",
    });
  }
}

export function buildAutoFillAvailableIntervals(
  dateIsos: string[],
  existingLocalBlocks: Array<{ start_time: string; end_time: string }>,
  timeZone: string
): Array<{ start_time: string; end_time: string }> {
  const busyRanges: Array<[number, number]> = existingLocalBlocks
    .map((b): [number, number] => [
      new Date(b.start_time).getTime(),
      new Date(b.end_time).getTime(),
    ])
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s);

  const results: Array<{ start_time: string; end_time: string }> = [];

  for (const dateIso of dateIsos) {
    const { dayStartMs, dayEndMs } = getZonedDayBoundsMs(dateIso, timeZone);
    if (dayEndMs <= dayStartMs) continue;

    let free: Array<[number, number]> = [[dayStartMs, dayEndMs]];

    for (const [bStart, bEnd] of busyRanges) {
      const clippedStart = Math.max(bStart, dayStartMs);
      const clippedEnd = Math.min(bEnd, dayEndMs);
      if (clippedEnd <= clippedStart) continue;

      const nextFree: Array<[number, number]> = [];
      for (const [fStart, fEnd] of free) {
        if (clippedEnd <= fStart || clippedStart >= fEnd) {
          nextFree.push([fStart, fEnd]);
          continue;
        }
        if (clippedStart > fStart) {
          nextFree.push([fStart, clippedStart]);
        }
        if (clippedEnd < fEnd) {
          nextFree.push([clippedEnd, fEnd]);
        }
      }
      free = nextFree;
      if (free.length === 0) break;
    }

    for (const [s, e] of free) {
      if (e - s >= 60_000) {
        results.push({
          start_time: new Date(s).toISOString(),
          end_time: new Date(e).toISOString(),
        });
      }
    }
  }

  return results;
}

export function getConsensusSlotBackground(
  availCount: number,
  maybeCount: number,
  busyCount: number,
  totalVisible: number
): string | undefined {
  const segments: Array<{ color: string; weight: number }> = [];
  if (availCount > 0) {
    const isOnlyPartialGreen = availCount < totalVisible && maybeCount === 0 && busyCount === 0;
    segments.push({
      color: isOnlyPartialGreen ? "var(--slot-green-soft)" : "var(--slot-green)",
      weight: availCount,
    });
  }
  if (maybeCount > 0) {
    segments.push({ color: "var(--slot-yellow)", weight: maybeCount });
  }
  if (busyCount > 0) {
    segments.push({ color: "var(--slot-red)", weight: busyCount });
  }

  if (segments.length === 0) return undefined;
  if (segments.length === 1) return segments[0].color;

  const totalWeight = segments.reduce((sum, s) => sum + s.weight, 0);
  const ranges: Array<{ color: string; start: number; end: number; width: number }> = [];
  let cursor = 0;
  for (const seg of segments) {
    const width = (seg.weight / totalWeight) * 100;
    ranges.push({ color: seg.color, start: cursor, end: cursor + width, width });
    cursor += width;
  }

  const stops: string[] = [];
  for (let i = 0; i < ranges.length; i++) {
    const cur = ranges[i];
    const prev = i > 0 ? ranges[i - 1] : null;
    const next = i < ranges.length - 1 ? ranges[i + 1] : null;

    const blendIn = prev ? Math.min(9, Math.min(prev.width, cur.width) * 0.35) : 0;
    const blendOut = next ? Math.min(9, Math.min(cur.width, next.width) * 0.35) : 0;

    const solidStart = Math.round((cur.start + blendIn) * 10) / 10;
    const solidEnd = Math.round((cur.end - blendOut) * 10) / 10;

    if (i === 0) {
      stops.push(`${cur.color} 0%`);
    } else {
      stops.push(`${cur.color} ${solidStart}%`);
    }

    if (i === ranges.length - 1) {
      stops.push(`${cur.color} 100%`);
    } else if (solidEnd > solidStart) {
      stops.push(`${cur.color} ${solidEnd}%`);
    }
  }

  return `linear-gradient(90deg, ${stops.join(", ")})`;
}
