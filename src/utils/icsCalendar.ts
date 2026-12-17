export type ParsedIcsEvent = {
  id: string;
  summary: string;
  location?: string;
  startIso: string;
  endIso: string;
  isAllDay: boolean;
  allDayDateIso?: string;
  calendarId?: string;
  calendarName?: string;
  calendarColor?: string;
  isBusy: boolean;
};

export type ParseIcsOptions = {
  rangeStartIso: string;
  rangeEndIso: string;
  fallbackTimeZone?: string;
  calendarId?: string;
  calendarName?: string;
  calendarColor?: string;
};

export type BuildIcsEventInput = {
  uid: string;
  title: string;
  description?: string;
  location?: string;
  startDate: string; // YYYY-MM-DD
  startTime?: string | null; // HH:mm or HH:mm:ss
  endTime?: string | null; // HH:mm or HH:mm:ss
  url?: string;
};

const MAX_OCCURRENCES_PER_EVENT = 500;
const MAX_ITERATIONS_PER_RULE = 4000;
const MAX_EVENTS_TOTAL = 2000;

const WINDOWS_TZ_ALIASES: Record<string, string> = {
  "AUS Eastern Standard Time": "Australia/Sydney",
  "E. Australia Standard Time": "Australia/Brisbane",
  "Cen. Australia Standard Time": "Australia/Adelaide",
  "AUS Central Standard Time": "Australia/Darwin",
  "W. Australia Standard Time": "Australia/Perth",
  "Tasmania Standard Time": "Australia/Hobart",
  "New Zealand Standard Time": "Pacific/Auckland",
  "Eastern Standard Time": "America/New_York",
  "US Eastern Standard Time": "America/Indiana/Indianapolis",
  "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver",
  "US Mountain Standard Time": "America/Phoenix",
  "Pacific Standard Time": "America/Los_Angeles",
  "Alaskan Standard Time": "America/Anchorage",
  "Hawaiian Standard Time": "Pacific/Honolulu",
  "Atlantic Standard Time": "America/Halifax",
  "GMT Standard Time": "Europe/London",
  "UTC": "UTC",
  "W. Europe Standard Time": "Europe/Berlin",
  "Romance Standard Time": "Europe/Paris",
  "Central European Standard Time": "Europe/Warsaw",
  "Central Europe Standard Time": "Europe/Budapest",
  "E. Europe Standard Time": "Europe/Chisinau",
  "FLE Standard Time": "Europe/Kiev",
  "GTB Standard Time": "Europe/Bucharest",
  "Russian Standard Time": "Europe/Moscow",
  "India Standard Time": "Asia/Kolkata",
  "Singapore Standard Time": "Asia/Singapore",
  "China Standard Time": "Asia/Shanghai",
  "Taipei Standard Time": "Asia/Taipei",
  "Tokyo Standard Time": "Asia/Tokyo",
  "Korea Standard Time": "Asia/Seoul",
  "Arabian Standard Time": "Asia/Dubai",
  "South Africa Standard Time": "Africa/Johannesburg",
  "E. South America Standard Time": "America/Sao_Paulo",
};

const WEEKDAY_NAMES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

type DateParts = {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number;
  minute: number;
  second: number;
  isDateOnly: boolean;
  isUtc: boolean;
  tzid?: string;
};

type RawVEvent = {
  uid: string;
  summary: string;
  location?: string;
  status?: string;
  transp?: string;
  dtStart?: DateParts;
  dtEnd?: DateParts;
  durationMs?: number;
  rrule?: string;
  exdates: DateParts[];
  recurrenceId?: DateParts;
};

function normalizeAndUnfold(raw: string): string[] {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const unfolded = normalized.replace(/\n[ \t]/g, "");
  return unfolded.split("\n");
}

function unescapeIcsText(val: string): string {
  return val
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

function escapeIcsText(val: string): string {
  return val
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

function resolveTimeZone(rawTz?: string, fallback?: string): string | undefined {
  const candidate = rawTz?.replace(/^"(.*)"$/, "$1").trim();
  const mapped = candidate ? WINDOWS_TZ_ALIASES[candidate] || candidate : fallback;
  if (!mapped) return undefined;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: mapped }).format(new Date(0));
    return mapped;
  } catch {
    if (fallback && fallback !== mapped) {
      try {
        Intl.DateTimeFormat("en-US", { timeZone: fallback }).format(new Date(0));
        return fallback;
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}

function parseContentLine(
  line: string
): { name: string; params: Record<string, string>; value: string } | null {
  let inQuotes = false;
  let colonIdx = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ":" && !inQuotes) {
      colonIdx = i;
      break;
    }
  }
  if (colonIdx <= 0) return null;

  const left = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);
  const segments: string[] = [];
  let current = "";
  inQuotes = false;
  for (let i = 0; i < left.length; i++) {
    const ch = left[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (ch === ";" && !inQuotes) {
      segments.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  segments.push(current);

  const name = segments[0]?.trim().toUpperCase();
  if (!name) return null;

  const params: Record<string, string> = {};
  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i];
    const eqIdx = seg.indexOf("=");
    if (eqIdx > 0) {
      const k = seg.slice(0, eqIdx).trim().toUpperCase();
      const v = seg.slice(eqIdx + 1).trim().replace(/^"(.*)"$/, "$1");
      params[k] = v;
    }
  }
  return { name, params, value };
}

function parseIcsDateValue(
  rawVal: string,
  params: Record<string, string>,
  fallbackTz?: string
): DateParts | null {
  const val = rawVal.trim();
  const isDateOnlyParam = params.VALUE?.toUpperCase() === "DATE";
  const tzid = params.TZID ? resolveTimeZone(params.TZID, fallbackTz) : undefined;

  const dateOnlyMatch = /^(\d{4})(\d{2})(\d{2})$/.exec(val);
  if (dateOnlyMatch || (isDateOnlyParam && /^\d{8}/.test(val))) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(val);
    if (!m) return null;
    return {
      year: Number(m[1]),
      month: Number(m[2]),
      day: Number(m[3]),
      hour: 0,
      minute: 0,
      second: 0,
      isDateOnly: true,
      isUtc: false,
      tzid,
    };
  }

  const dtMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i.exec(val);
  if (!dtMatch) return null;

  return {
    year: Number(dtMatch[1]),
    month: Number(dtMatch[2]),
    day: Number(dtMatch[3]),
    hour: Number(dtMatch[4]),
    minute: Number(dtMatch[5]),
    second: Number(dtMatch[6]),
    isDateOnly: false,
    isUtc: Boolean(dtMatch[7]),
    tzid,
  };
}

function parseIsoDurationMs(raw: string): number | undefined {
  const match =
    /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
      raw.trim()
    );
  if (!match) return undefined;
  const sign = match[1] === "-" ? -1 : 1;
  const weeks = Number(match[2] || 0);
  const days = Number(match[3] || 0);
  const hours = Number(match[4] || 0);
  const mins = Number(match[5] || 0);
  const secs = Number(match[6] || 0);
  const totalMs =
    ((weeks * 7 + days) * 86400 + hours * 3600 + mins * 60 + secs) * 1000;
  return totalMs > 0 ? sign * totalMs : undefined;
}

function getTzParts(utcMs: number, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(new Date(utcMs));
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== "literal") {
      map[p.type] = Number(p.value);
    }
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour === 24 ? 0 : map.hour,
    minute: map.minute,
    second: map.second,
  };
}

function datePartsToEpochMs(parts: DateParts, fallbackTz?: string): number {
  if (parts.isDateOnly) {
    return new Date(parts.year, parts.month - 1, parts.day, 0, 0, 0, 0).getTime();
  }
  if (parts.isUtc) {
    return Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
  }
  const tz = resolveTimeZone(parts.tzid, fallbackTz);
  if (!tz) {
    return new Date(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
      0
    ).getTime();
  }

  // Two-pass zoned wall-clock conversion handling DST boundaries
  const targetAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );
  const firstObserved = getTzParts(targetAsUtc, tz);
  const firstObservedAsUtc = Date.UTC(
    firstObserved.year,
    firstObserved.month - 1,
    firstObserved.day,
    firstObserved.hour,
    firstObserved.minute,
    firstObserved.second
  );
  const pass1 = targetAsUtc + (targetAsUtc - firstObservedAsUtc);
  const secondObserved = getTzParts(pass1, tz);
  const secondObservedAsUtc = Date.UTC(
    secondObserved.year,
    secondObserved.month - 1,
    secondObserved.day,
    secondObserved.hour,
    secondObserved.minute,
    secondObserved.second
  );
  return pass1 + (targetAsUtc - secondObservedAsUtc);
}

function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(
    day
  ).padStart(2, "0")}`;
}

function occurrenceKey(parts: DateParts, fallbackTz?: string): string {
  if (parts.isDateOnly) {
    return formatYmd(parts.year, parts.month, parts.day);
  }
  return String(datePartsToEpochMs(parts, fallbackTz));
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function dayOfWeekUtc(year: number, month: number, day: number): number {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function nthWeekdayInMonth(
  year: number,
  month: number,
  weekdayIdx: number,
  nth?: number
): number[] {
  const totalDays = daysInMonth(year, month);
  const matches: number[] = [];
  for (let d = 1; d <= totalDays; d++) {
    if (dayOfWeekUtc(year, month, d) === weekdayIdx) {
      matches.push(d);
    }
  }
  if (nth === undefined) return matches;
  if (nth > 0) {
    return nth <= matches.length ? [matches[nth - 1]] : [];
  }
  const idx = matches.length + nth;
  return idx >= 0 && idx < matches.length ? [matches[idx]] : [];
}

type ParsedRRule = {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  count?: number;
  untilMs?: number;
  byDay: Array<{ weekday: number; nth?: number }>;
  byMonthDay: number[];
  byMonth: number[];
  wkst: number;
};

function parseRRule(raw: string, fallbackTz?: string): ParsedRRule | null {
  const map: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0) {
      map[part.slice(0, eq).trim().toUpperCase()] = part.slice(eq + 1).trim();
    }
  }
  const freq = map.FREQ as ParsedRRule["freq"] | undefined;
  if (!freq || !["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) {
    return null;
  }

  const interval = Math.max(1, Number(map.INTERVAL || 1) || 1);
  const count = map.COUNT ? Math.max(1, Number(map.COUNT) || 1) : undefined;
  let untilMs: number | undefined;
  if (map.UNTIL) {
    const parsedUntil = parseIcsDateValue(map.UNTIL, {}, fallbackTz);
    if (parsedUntil) {
      untilMs = parsedUntil.isDateOnly
        ? new Date(
            parsedUntil.year,
            parsedUntil.month - 1,
            parsedUntil.day,
            23,
            59,
            59,
            999
          ).getTime()
        : datePartsToEpochMs(parsedUntil, fallbackTz);
    }
  }

  const byDay: Array<{ weekday: number; nth?: number }> = [];
  if (map.BYDAY) {
    for (const token of map.BYDAY.split(",")) {
      const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(token.trim());
      if (m) {
        const wd = WEEKDAY_NAMES.indexOf(
          m[2].toUpperCase() as (typeof WEEKDAY_NAMES)[number]
        );
        if (wd >= 0) {
          byDay.push({
            weekday: wd,
            nth: m[1] !== undefined ? Number(m[1]) : undefined,
          });
        }
      }
    }
  }

  const byMonthDay = map.BYMONTHDAY
    ? map.BYMONTHDAY.split(",")
        .map((n) => Number(n.trim()))
        .filter((n) => Number.isInteger(n) && n !== 0)
    : [];

  const byMonth = map.BYMONTH
    ? map.BYMONTH.split(",")
        .map((n) => Number(n.trim()))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 12)
    : [];

  const wkstIdx = map.WKST
    ? WEEKDAY_NAMES.indexOf(map.WKST.toUpperCase() as (typeof WEEKDAY_NAMES)[number])
    : 1;

  return {
    freq,
    interval,
    count,
    untilMs,
    byDay,
    byMonthDay,
    byMonth,
    wkst: wkstIdx >= 0 ? wkstIdx : 1,
  };
}

function expandOccurrences(
  ev: RawVEvent,
  rangeStartMs: number,
  rangeEndMs: number,
  fallbackTz?: string
): DateParts[] {
  const dtStart = ev.dtStart;
  if (!dtStart) return [];

  if (!ev.rrule) {
    return [dtStart];
  }

  const rule = parseRRule(ev.rrule, fallbackTz);
  if (!rule) {
    return [dtStart];
  }

  const hardEndMs =
    rule.untilMs !== undefined ? Math.min(rangeEndMs, rule.untilMs) : rangeEndMs;
  if (datePartsToEpochMs(dtStart, fallbackTz) > hardEndMs) {
    return [];
  }

  const results: DateParts[] = [];
  const dtStartUtcDate = new Date(
    Date.UTC(dtStart.year, dtStart.month - 1, dtStart.day)
  );
  const startWall = {
    hour: dtStart.hour,
    minute: dtStart.minute,
    second: dtStart.second,
    isDateOnly: dtStart.isDateOnly,
    isUtc: dtStart.isUtc,
    tzid: dtStart.tzid,
  };

  let generatedCount = 0;
  let iterations = 0;

  const pushCandidate = (y: number, m: number, d: number): "ok" | "past" | "cap" => {
    const candidate: DateParts = { year: y, month: m, day: d, ...startWall };
    const candMs = datePartsToEpochMs(candidate, fallbackTz);
    const startMs = datePartsToEpochMs(dtStart, fallbackTz);
    if (candMs < startMs) return "ok";
    if (candMs > hardEndMs) return "past";
    generatedCount++;
    if (rule.count !== undefined && generatedCount > rule.count) return "cap";
    if (results.length >= MAX_OCCURRENCES_PER_EVENT) return "cap";
    results.push(candidate);
    if (rule.count !== undefined && generatedCount >= rule.count) return "cap";
    return "ok";
  };

  if (rule.freq === "DAILY") {
    let stepIndex = 0;
    if (rule.count === undefined) {
      const startMs = datePartsToEpochMs(dtStart, fallbackTz);
      const stepMs = rule.interval * 86400000;
      if (rangeStartMs > startMs + stepMs * 2) {
        stepIndex = Math.max(0, Math.floor((rangeStartMs - startMs) / stepMs) - 2);
      }
    }

    while (iterations++ < MAX_ITERATIONS_PER_RULE) {
      const cur = new Date(
        dtStartUtcDate.getTime() + stepIndex * rule.interval * 86400000
      );
      stepIndex++;
      const y = cur.getUTCFullYear();
      const m = cur.getUTCMonth() + 1;
      const d = cur.getUTCDate();
      if (rule.byMonth.length > 0 && !rule.byMonth.includes(m)) continue;
      if (
        rule.byDay.length > 0 &&
        !rule.byDay.some((b) => b.weekday === cur.getUTCDay())
      ) {
        continue;
      }
      const status = pushCandidate(y, m, d);
      if (status !== "ok") break;
    }
  } else if (rule.freq === "WEEKLY") {
    const targetDays =
      rule.byDay.length > 0
        ? Array.from(new Set(rule.byDay.map((b) => b.weekday)))
        : [dtStartUtcDate.getUTCDay()];

    // Align to start of DTSTART's week based on WKST
    const startDow = dtStartUtcDate.getUTCDay();
    const diffToWkst = (startDow - rule.wkst + 7) % 7;
    const week0Start = new Date(dtStartUtcDate.getTime() - diffToWkst * 86400000);

    let weekIndex = 0;
    if (rule.count === undefined) {
      const weekStepMs = rule.interval * 7 * 86400000;
      if (rangeStartMs > week0Start.getTime() + weekStepMs * 2) {
        weekIndex = Math.max(
          0,
          Math.floor((rangeStartMs - week0Start.getTime()) / weekStepMs) - 2
        );
      }
    }

    while (iterations++ < MAX_ITERATIONS_PER_RULE) {
      const wkStart = new Date(
        week0Start.getTime() + weekIndex * rule.interval * 7 * 86400000
      );
      weekIndex++;

      let stop = false;
      for (let offset = 0; offset < 7; offset++) {
        const cur = new Date(wkStart.getTime() + offset * 86400000);
        if (!targetDays.includes(cur.getUTCDay())) continue;
        const y = cur.getUTCFullYear();
        const m = cur.getUTCMonth() + 1;
        const d = cur.getUTCDate();
        if (rule.byMonth.length > 0 && !rule.byMonth.includes(m)) continue;
        const status = pushCandidate(y, m, d);
        if (status !== "ok") {
          stop = true;
          break;
        }
      }
      if (stop) break;
    }
  } else if (rule.freq === "MONTHLY") {
    let monthOffset = 0;
    while (iterations++ < MAX_ITERATIONS_PER_RULE) {
      const totalMonths = dtStart.year * 12 + (dtStart.month - 1) + monthOffset;
      monthOffset += rule.interval;
      const y = Math.floor(totalMonths / 12);
      const m = (totalMonths % 12) + 1;
      if (rule.byMonth.length > 0 && !rule.byMonth.includes(m)) continue;

      const totalDays = daysInMonth(y, m);
      let candidateDays: number[] = [];

      if (rule.byDay.length > 0) {
        const set = new Set<number>();
        for (const bd of rule.byDay) {
          for (const d of nthWeekdayInMonth(y, m, bd.weekday, bd.nth)) {
            set.add(d);
          }
        }
        candidateDays = Array.from(set).sort((a, b) => a - b);
      } else if (rule.byMonthDay.length > 0) {
        const set = new Set<number>();
        for (const md of rule.byMonthDay) {
          const resolved = md > 0 ? md : totalDays + 1 + md;
          if (resolved >= 1 && resolved <= totalDays) set.add(resolved);
        }
        candidateDays = Array.from(set).sort((a, b) => a - b);
      } else if (dtStart.day <= totalDays) {
        candidateDays = [dtStart.day];
      }

      let stop = false;
      for (const d of candidateDays) {
        const status = pushCandidate(y, m, d);
        if (status !== "ok") {
          stop = true;
          break;
        }
      }
      if (stop) break;
      if (Date.UTC(y, m - 1, 1) > hardEndMs + 86400000 * 32) break;
    }
  } else if (rule.freq === "YEARLY") {
    let yearOffset = 0;
    while (iterations++ < MAX_ITERATIONS_PER_RULE) {
      const y = dtStart.year + yearOffset;
      yearOffset += rule.interval;
      const months =
        rule.byMonth.length > 0
          ? [...rule.byMonth].sort((a, b) => a - b)
          : [dtStart.month];

      let stop = false;
      for (const m of months) {
        const totalDays = daysInMonth(y, m);
        let candidateDays: number[] = [];
        if (rule.byDay.length > 0) {
          const set = new Set<number>();
          for (const bd of rule.byDay) {
            for (const d of nthWeekdayInMonth(y, m, bd.weekday, bd.nth)) {
              set.add(d);
            }
          }
          candidateDays = Array.from(set).sort((a, b) => a - b);
        } else if (rule.byMonthDay.length > 0) {
          const set = new Set<number>();
          for (const md of rule.byMonthDay) {
            const resolved = md > 0 ? md : totalDays + 1 + md;
            if (resolved >= 1 && resolved <= totalDays) set.add(resolved);
          }
          candidateDays = Array.from(set).sort((a, b) => a - b);
        } else if (dtStart.day <= totalDays) {
          candidateDays = [dtStart.day];
        }

        for (const d of candidateDays) {
          const status = pushCandidate(y, m, d);
          if (status !== "ok") {
            stop = true;
            break;
          }
        }
        if (stop) break;
      }
      if (stop) break;
      if (Date.UTC(y, 0, 1) > hardEndMs + 86400000 * 366) break;
    }
  }

  return results;
}

export function parseIcsEvents(
  icsText: string,
  options: ParseIcsOptions
): { calendarName?: string; events: ParsedIcsEvent[] } {
  const rangeStartMs = new Date(options.rangeStartIso).getTime();
  const rangeEndMs = new Date(options.rangeEndIso).getTime();
  const fallbackTz = options.fallbackTimeZone;

  const lines = normalizeAndUnfold(icsText);
  let extractedCalName: string | undefined;

  const rawEvents: RawVEvent[] = [];
  let inVEvent = false;
  let depthOther = 0;
  let current: RawVEvent | null = null;
  let syntheticUidSeq = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const upper = trimmed.toUpperCase();

    if (upper === "BEGIN:VEVENT") {
      inVEvent = true;
      depthOther = 0;
      current = {
        uid: `ics-${syntheticUidSeq++}`,
        summary: "(No title)",
        exdates: [],
      };
      continue;
    }

    if (upper === "END:VEVENT") {
      if (current && current.dtStart) {
        rawEvents.push(current);
      }
      inVEvent = false;
      current = null;
      continue;
    }

    if (!inVEvent) {
      if (upper.startsWith("X-WR-CALNAME:")) {
        const nameVal = unescapeIcsText(trimmed.slice("X-WR-CALNAME:".length).trim());
        if (nameVal) extractedCalName = nameVal;
      }
      continue;
    }

    if (upper.startsWith("BEGIN:")) {
      depthOther++;
      continue;
    }
    if (upper.startsWith("END:")) {
      if (depthOther > 0) depthOther--;
      continue;
    }
    if (depthOther > 0 || !current) continue;

    const parsed = parseContentLine(line);
    if (!parsed) continue;

    switch (parsed.name) {
      case "UID":
        if (parsed.value.trim()) current.uid = parsed.value.trim();
        break;
      case "SUMMARY": {
        const s = unescapeIcsText(parsed.value).trim();
        if (s) current.summary = s;
        break;
      }
      case "LOCATION": {
        const loc = unescapeIcsText(parsed.value).trim();
        if (loc) current.location = loc;
        break;
      }
      case "STATUS":
        current.status = parsed.value.trim().toUpperCase();
        break;
      case "TRANSP":
        current.transp = parsed.value.trim().toUpperCase();
        break;
      case "DTSTART": {
        const dt = parseIcsDateValue(parsed.value, parsed.params, fallbackTz);
        if (dt) current.dtStart = dt;
        break;
      }
      case "DTEND": {
        const dt = parseIcsDateValue(parsed.value, parsed.params, fallbackTz);
        if (dt) current.dtEnd = dt;
        break;
      }
      case "DURATION": {
        const dur = parseIsoDurationMs(parsed.value);
        if (dur !== undefined) current.durationMs = dur;
        break;
      }
      case "RRULE":
        current.rrule = parsed.value.trim();
        break;
      case "EXDATE":
        for (const item of parsed.value.split(",")) {
          const dt = parseIcsDateValue(item, parsed.params, fallbackTz);
          if (dt) current.exdates.push(dt);
        }
        break;
      case "RECURRENCE-ID": {
        const dt = parseIcsDateValue(parsed.value, parsed.params, fallbackTz);
        if (dt) current.recurrenceId = dt;
        break;
      }
      default:
        break;
    }
  }

  // Group overrides by UID so modified recurring instances replace master occurrences
  const overrideMap = new Map<string, Map<string, RawVEvent>>();
  const masterEvents: RawVEvent[] = [];

  for (const ev of rawEvents) {
    if (ev.recurrenceId) {
      let byRecId = overrideMap.get(ev.uid);
      if (!byRecId) {
        byRecId = new Map<string, RawVEvent>();
        overrideMap.set(ev.uid, byRecId);
      }
      byRecId.set(occurrenceKey(ev.recurrenceId, fallbackTz), ev);
    } else {
      masterEvents.push(ev);
    }
  }

  const calName = options.calendarName || extractedCalName;
  const output: ParsedIcsEvent[] = [];

  const emitInstance = (ev: RawVEvent, occStart: DateParts, baseDurationMs: number, occSuffix: string) => {
    if (output.length >= MAX_EVENTS_TOTAL) return;
    if (ev.status === "CANCELLED") return;

    const isBusy = ev.transp !== "TRANSPARENT";
    const startMs = datePartsToEpochMs(occStart, fallbackTz);

    if (occStart.isDateOnly) {
      const totalDays = Math.max(1, Math.round(baseDurationMs / 86400000));
      for (let dIdx = 0; dIdx < totalDays; dIdx++) {
        if (output.length >= MAX_EVENTS_TOTAL) break;
        const curDate = new Date(occStart.year, occStart.month - 1, occStart.day + dIdx);
        const blockStart = new Date(curDate);
        blockStart.setHours(0, 0, 0, 0);
        const blockEnd = new Date(curDate);
        blockEnd.setHours(23, 59, 0, 0);

        if (blockEnd.getTime() < rangeStartMs || blockStart.getTime() > rangeEndMs) {
          continue;
        }

        const dateIso = formatYmd(
          curDate.getFullYear(),
          curDate.getMonth() + 1,
          curDate.getDate()
        );

        output.push({
          id: `${options.calendarId || "ics"}::${ev.uid}::${occSuffix}-d${dIdx}`,
          summary: ev.summary,
          location: ev.location,
          startIso: blockStart.toISOString(),
          endIso: blockEnd.toISOString(),
          isAllDay: true,
          allDayDateIso: dateIso,
          calendarId: options.calendarId,
          calendarName: calName,
          calendarColor: options.calendarColor,
          isBusy,
        });
      }
      return;
    }

    const endMs = startMs + baseDurationMs;
    if (endMs <= startMs) return;
    if (endMs < rangeStartMs || startMs > rangeEndMs) return;

    output.push({
      id: `${options.calendarId || "ics"}::${ev.uid}::${occSuffix}`,
      summary: ev.summary,
      location: ev.location,
      startIso: new Date(startMs).toISOString(),
      endIso: new Date(endMs).toISOString(),
      isAllDay: false,
      calendarId: options.calendarId,
      calendarName: calName,
      calendarColor: options.calendarColor,
      isBusy,
    });
  };

  for (const ev of masterEvents) {
    if (output.length >= MAX_EVENTS_TOTAL) break;
    if (!ev.dtStart) continue;

    const masterStartMs = datePartsToEpochMs(ev.dtStart, fallbackTz);
    let baseDurationMs: number;
    if (ev.dtEnd) {
      const masterEndMs = datePartsToEpochMs(ev.dtEnd, fallbackTz);
      baseDurationMs = Math.max(
        ev.dtStart.isDateOnly ? 86400000 : 1800000,
        masterEndMs - masterStartMs
      );
    } else if (ev.durationMs !== undefined && ev.durationMs > 0) {
      baseDurationMs = ev.durationMs;
    } else {
      baseDurationMs = ev.dtStart.isDateOnly ? 86400000 : 3600000;
    }

    const exdateKeys = new Set(ev.exdates.map((ex) => occurrenceKey(ex, fallbackTz)));
    const overridesForUid = overrideMap.get(ev.uid);
    const occurrences = expandOccurrences(ev, rangeStartMs, rangeEndMs, fallbackTz);

    for (let idx = 0; idx < occurrences.length; idx++) {
      const occ = occurrences[idx];
      const key = occurrenceKey(occ, fallbackTz);
      if (exdateKeys.has(key)) continue;

      if (overridesForUid?.has(key)) {
        const overrideEv = overridesForUid.get(key)!;
        overridesForUid.delete(key);
        if (overrideEv.dtStart) {
          const ovStartMs = datePartsToEpochMs(overrideEv.dtStart, fallbackTz);
          const ovDur = overrideEv.dtEnd
            ? Math.max(
                overrideEv.dtStart.isDateOnly ? 86400000 : 1800000,
                datePartsToEpochMs(overrideEv.dtEnd, fallbackTz) - ovStartMs
              )
            : overrideEv.durationMs ?? baseDurationMs;
          emitInstance(overrideEv, overrideEv.dtStart, ovDur, `ov-${idx}-${key}`);
        }
        continue;
      }

      emitInstance(ev, occ, baseDurationMs, `${idx}-${key}`);
    }

    // Emit any remaining standalone overrides for this UID that fell in-range
    if (overridesForUid && overridesForUid.size > 0) {
      let ovIdx = 0;
      for (const overrideEv of overridesForUid.values()) {
        if (!overrideEv.dtStart) continue;
        const ovStartMs = datePartsToEpochMs(overrideEv.dtStart, fallbackTz);
        const ovDur = overrideEv.dtEnd
          ? Math.max(
              overrideEv.dtStart.isDateOnly ? 86400000 : 1800000,
              datePartsToEpochMs(overrideEv.dtEnd, fallbackTz) - ovStartMs
            )
          : overrideEv.durationMs ?? baseDurationMs;
        emitInstance(overrideEv, overrideEv.dtStart, ovDur, `ov-extra-${ovIdx++}`);
      }
      overrideMap.delete(ev.uid);
    }
  }

  // Emit any orphan RECURRENCE-ID events whose master wasn't returned
  for (const overridesForUid of overrideMap.values()) {
    let ovIdx = 0;
    for (const overrideEv of overridesForUid.values()) {
      if (!overrideEv.dtStart) continue;
      const ovStartMs = datePartsToEpochMs(overrideEv.dtStart, fallbackTz);
      const ovDur = overrideEv.dtEnd
        ? Math.max(
            overrideEv.dtStart.isDateOnly ? 86400000 : 1800000,
            datePartsToEpochMs(overrideEv.dtEnd, fallbackTz) - ovStartMs
          )
        : overrideEv.durationMs ?? (overrideEv.dtStart.isDateOnly ? 86400000 : 3600000);
      emitInstance(overrideEv, overrideEv.dtStart, ovDur, `orphan-${ovIdx++}`);
    }
  }

  output.sort((a, b) => a.startIso.localeCompare(b.startIso));
  return { calendarName: calName, events: output };
}

function formatUtcTimestampIcs(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  const h = String(date.getUTCHours()).padStart(2, "0");
  const min = String(date.getUTCMinutes()).padStart(2, "0");
  const s = String(date.getUTCSeconds()).padStart(2, "0");
  return `${y}${m}${d}T${h}${min}${s}Z`;
}

function formatLocalDateTimeIcs(dateStr: string, timeStr: string): string {
  const compactDate = dateStr.replace(/-/g, "");
  const parts = timeStr.split(":");
  const hh = String(Number(parts[0] || 0)).padStart(2, "0");
  const mm = String(Number(parts[1] || 0)).padStart(2, "0");
  const ss = String(Number(parts[2] || 0)).padStart(2, "0");
  return `${compactDate}T${hh}${mm}${ss}`;
}

export function buildIcsEvent(input: BuildIcsEventInput): string {
  const dtStamp = formatUtcTimestampIcs(new Date());
  const cleanUid = `${input.uid.replace(/[^a-zA-Z0-9._@-]/g, "-")}@groupsync`;
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//GroupSync//Collaborative Scheduling Terminal//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${cleanUid}`,
    `DTSTAMP:${dtStamp}`,
    `SUMMARY:${escapeIcsText(input.title.trim() || "GroupSync Event")}`,
  ];

  const cleanDate = input.startDate.trim();
  if (input.startTime && input.startTime.trim()) {
    const startDt = formatLocalDateTimeIcs(cleanDate, input.startTime.trim());
    let endTime = input.endTime?.trim();
    if (!endTime) {
      const [hRaw, mRaw] = input.startTime.trim().split(":");
      const endTotalMins = Number(hRaw || 0) * 60 + Number(mRaw || 0) + 60;
      const clampedMins = Math.min(23 * 60 + 59, endTotalMins);
      endTime = `${String(Math.floor(clampedMins / 60)).padStart(2, "0")}:${String(
        clampedMins % 60
      ).padStart(2, "0")}:00`;
    }
    const endDt = formatLocalDateTimeIcs(cleanDate, endTime);
    lines.push(`DTSTART:${startDt}`);
    lines.push(`DTEND:${endDt}`);
  } else {
    const [y, m, d] = cleanDate.split("-").map(Number);
    const startCompact = formatYmd(y, m, d).replace(/-/g, "");
    const nextDay = new Date(Date.UTC(y, m - 1, d + 1));
    const endCompact = formatYmd(
      nextDay.getUTCFullYear(),
      nextDay.getUTCMonth() + 1,
      nextDay.getUTCDate()
    ).replace(/-/g, "");
    lines.push(`DTSTART;VALUE=DATE:${startCompact}`);
    lines.push(`DTEND;VALUE=DATE:${endCompact}`);
  }

  if (input.description?.trim()) {
    lines.push(`DESCRIPTION:${escapeIcsText(input.description.trim())}`);
  }
  if (input.location?.trim()) {
    lines.push(`LOCATION:${escapeIcsText(input.location.trim())}`);
  }
  if (input.url?.trim()) {
    lines.push(`URL:${input.url.trim()}`);
  }

  lines.push("STATUS:CONFIRMED");
  lines.push("END:VEVENT");
  lines.push("END:VCALENDAR");

  return `${lines.join("\r\n")}\r\n`;
}

export function downloadIcsFile(filename: string, content: string): void {
  if (typeof window === "undefined") return;
  const safeName = filename.endsWith(".ics") ? filename : `${filename}.ics`;
  const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = safeName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
