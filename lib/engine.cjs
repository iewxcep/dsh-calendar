'use strict';

/**
 * Shared, dependency-free calendar primitives used by the Host and the browser
 * bundle. Timed events store local wall-clock strings (`YYYY-MM-DDTHH:mm:ss`)
 * so a recurring meeting keeps its wall-clock time across DST changes. All-day
 * events store date keys and an exclusive end date.
 */

const MS_MINUTE = 60_000;
const MS_DAY = 86_400_000;
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIMED_STAMP_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;
const FREQUENCIES = ['daily', 'weekly', 'monthly', 'yearly'];
const MAX_YEAR = 9999;

const pad2 = (n) => String(n).padStart(2, '0');

function partsFromUtcMs(ms) {
  const d = new Date(ms);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}

function utcMsFromParts(y, m, d, h = 0, min = 0, s = 0) {
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d);
  dt.setUTCHours(h, min, s, 0);
  return dt.getTime();
}

function localMsFromParts(y, m, d, h = 0, min = 0, s = 0) {
  const dt = new Date(0);
  dt.setFullYear(y, m - 1, d);
  dt.setHours(h, min, s, 0);
  return dt.getTime();
}

function daysInMonth(y, m) {
  return new Date(utcMsFromParts(y, m + 1, 0)).getUTCDate();
}

function dateKeyFromParts(y, m, d) {
  return `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
}

function parseDateKey(key) {
  if (typeof key !== 'string') throw new TypeError('date key must be a string');
  const match = DATE_KEY_RE.exec(key);
  if (!match) throw new RangeError(`invalid date key: ${JSON.stringify(key)}`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (y < 1 || y > MAX_YEAR || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) {
    throw new RangeError(`invalid date key: ${JSON.stringify(key)}`);
  }
  return { y, m, d };
}

function dateKeyToCivilMs(key) {
  const { y, m, d } = parseDateKey(key);
  return utcMsFromParts(y, m, d);
}

function civilMsToDateKey(ms) {
  const { y, m, d } = partsFromUtcMs(ms);
  return dateKeyFromParts(y, m, d);
}

function addDaysKey(key, days) {
  return civilMsToDateKey(dateKeyToCivilMs(key) + Math.trunc(days) * MS_DAY);
}

/** Add calendar months, clamping the day to the target month's last day. */
function addMonthsKey(key, months) {
  const { y, m, d } = parseDateKey(key);
  const total = y * 12 + (m - 1) + Math.trunc(months);
  const y2 = Math.floor(total / 12);
  const m2 = total - y2 * 12 + 1;
  if (y2 < 1 || y2 > MAX_YEAR) return key;
  return dateKeyFromParts(y2, m2, Math.min(d, daysInMonth(y2, m2)));
}

function weekdayOfDateKey(key) {
  return new Date(dateKeyToCivilMs(key)).getUTCDay();
}

/** 0 = Sunday … 6 = Saturday. */
function startOfWeekKey(key, weekStart = 1) {
  const ws = weekStart === 0 ? 0 : 1;
  return addDaysKey(key, -((weekdayOfDateKey(key) - ws + 7) % 7));
}

function daysBetweenDateKeys(a, b) {
  return Math.round((dateKeyToCivilMs(b) - dateKeyToCivilMs(a)) / MS_DAY);
}

function localDateToMs(key) {
  const { y, m, d } = parseDateKey(key);
  return localMsFromParts(y, m, d, 0, 0, 0);
}

function localWallToMs(stamp) {
  if (typeof stamp !== 'string') throw new TypeError('timestamp must be a string');
  const match = TIMED_STAMP_RE.exec(stamp);
  if (!match) throw new RangeError(`invalid local timestamp: ${JSON.stringify(stamp)}`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const h = Number(match[4]);
  const min = Number(match[5]);
  const s = Number(match[6] || 0);
  if (y < 1 || y > MAX_YEAR || m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)
    || h > 23 || min > 59 || s > 59) {
    throw new RangeError(`invalid local timestamp: ${JSON.stringify(stamp)}`);
  }
  const ms = localMsFromParts(y, m, d, h, min, s);
  const dt = new Date(ms);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d
    || dt.getHours() !== h || dt.getMinutes() !== min || dt.getSeconds() !== s) {
    throw new RangeError(`local timestamp does not exist in this timezone: ${stamp}`);
  }
  return ms;
}

/** Normalise `YYYY-MM-DDTHH:mm` to `YYYY-MM-DDTHH:mm:00`; null when invalid. */
function normalizeTimeStamp(input) {
  if (typeof input !== 'string') return null;
  const match = TIMED_STAMP_RE.exec(input);
  if (!match) return null;
  const normalized = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6] || '00'}`;
  try {
    localWallToMs(normalized);
    return normalized;
  } catch {
    return null;
  }
}

function normalizeDateKey(input) {
  if (typeof input !== 'string' || !DATE_KEY_RE.test(input)) return null;
  try {
    parseDateKey(input);
    return input;
  } catch {
    return null;
  }
}

function msToLocalStamp(ms) {
  const d = new Date(ms);
  return `${dateKeyFromParts(d.getFullYear(), d.getMonth() + 1, d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function msToDateKey(ms) {
  const d = new Date(ms);
  return dateKeyFromParts(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

function todayKey(nowMs = Date.now()) {
  return msToDateKey(nowMs);
}

function dateKeyOfStamp(stamp) {
  return stamp.slice(0, 10);
}

function addMinutesToStamp(stamp, minutes) {
  return msToLocalStamp(localWallToMs(stamp) + Math.trunc(minutes) * MS_MINUTE);
}

function startMsOfStamp(event, stamp) {
  return event.allDay ? localDateToMs(stamp) : localWallToMs(stamp);
}

function stampForDate(event, dateKey) {
  return event.allDay ? dateKey : `${dateKey}${event.start.slice(10)}`;
}

/**
 * Endless candidate starts in increasing order, bounded by the requested
 * range. Count and EXDATE filtering are applied by the caller.
 */
function* candidateStarts(event, rangeEndMs) {
  const rec = event.recurrence;
  const start = event.start;
  if (startMsOfStamp(event, start) >= rangeEndMs) return;
  if (!rec || !FREQUENCIES.includes(rec.freq)) {
    yield start;
    return;
  }

  const startDate = start.slice(0, 10);
  const timePart = event.allDay ? '' : start.slice(10);
  const interval = Math.max(1, Math.trunc(Number(rec.interval) || 1));
  const limitedUntil = rec.endType === 'until' && typeof rec.until === 'string' ? rec.until : null;
  const { y: sy, m: sm, d: sd } = parseDateKey(startDate);

  if (rec.freq === 'weekly') {
    // DTSTART is always the first occurrence, even when its weekday is not in
    // BYDAY. Later candidates come from each selected weekday in each period.
    yield start;
    const rawDays = Array.isArray(rec.daysOfWeek) && rec.daysOfWeek.length > 0
      ? rec.daysOfWeek : [weekdayOfDateKey(startDate)];
    const days = [...new Set(rawDays)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b);
    if (days.length === 0) return;
    const weekAnchor = addDaysKey(startDate, -weekdayOfDateKey(startDate));
    // k = 0 includes the later selected weekdays in DTSTART's own week.
    for (let k = 0; k <= 200000; k += 1) {
      const weekStart = addDaysKey(weekAnchor, k * interval * 7);
      if (Number(weekStart.slice(0, 4)) > MAX_YEAR) return;
      for (const weekday of days) {
        const dateKey = addDaysKey(weekStart, weekday);
        if (dateKey <= startDate) continue;
        if (Number(dateKey.slice(0, 4)) > MAX_YEAR) return;
        if (limitedUntil && dateKey > limitedUntil) return;
        const ms = startMsOfStamp(event, `${dateKey}${timePart}`);
        if (ms >= rangeEndMs) return;
        yield `${dateKey}${timePart}`;
      }
    }
    return;
  }

  if (rec.freq === 'daily') {
    for (let k = 0; k <= 400000; k += 1) {
      if (k * interval > 3_650_000) return;
      const dateKey = addDaysKey(startDate, k * interval);
      if (Number(dateKey.slice(0, 4)) > MAX_YEAR) return;
      if (limitedUntil && dateKey > limitedUntil) return;
      const ms = startMsOfStamp(event, `${dateKey}${timePart}`);
      if (ms >= rangeEndMs) return;
      yield `${dateKey}${timePart}`;
    }
    return;
  }

  if (rec.freq === 'monthly') {
    const startMonth = sy * 12 + (sm - 1);
    for (let k = 0; k <= 120000; k += 1) {
      const total = startMonth + k * interval;
      const y = Math.floor(total / 12);
      const m = total - y * 12 + 1;
      if (y > MAX_YEAR) return;
      if (sd > daysInMonth(y, m)) continue;
      const dateKey = dateKeyFromParts(y, m, sd);
      if (limitedUntil && dateKey > limitedUntil) return;
      const ms = startMsOfStamp(event, `${dateKey}${timePart}`);
      if (ms >= rangeEndMs) return;
      yield `${dateKey}${timePart}`;
    }
    return;
  }

  // yearly
  for (let k = 0; k <= 12000; k += 1) {
    const y = sy + k * interval;
    if (y > MAX_YEAR) return;
    if (sd > daysInMonth(y, sm)) continue;
    const dateKey = dateKeyFromParts(y, sm, sd);
    if (limitedUntil && dateKey > limitedUntil) return;
    const ms = startMsOfStamp(event, `${dateKey}${timePart}`);
    if (ms >= rangeEndMs) return;
    yield `${dateKey}${timePart}`;
  }
}

/** Occurrence start stamps for one event, bounded by rangeEndMs. */
function* occurrenceStartStamps(event, rangeEndMs) {
  if (!event || typeof event !== 'object' || typeof event.start !== 'string') {
    throw new TypeError('event.start is required');
  }
  if (!event.recurrence) {
    if (startMsOfStamp(event, event.start) < rangeEndMs) yield event.start;
    return;
  }
  const count = event.recurrence.endType === 'count'
    ? Math.max(0, Math.trunc(Number(event.recurrence.count) || 0)) : Infinity;
  let yielded = 0;
  for (const stamp of candidateStarts(event, rangeEndMs)) {
    if (yielded >= count) return;
    yielded += 1;
    yield stamp;
  }
}

function occurrenceFromStart(event, startStamp) {
  const startMs = startMsOfStamp(event, startStamp);
  let endMs;
  let endStamp;
  if (event.allDay) {
    const span = Math.max(1, daysBetweenDateKeys(dateKeyOfStamp(event.start), event.end));
    endStamp = addDaysKey(dateKeyOfStamp(startStamp), span);
    endMs = localDateToMs(endStamp);
  } else {
    const duration = localWallToMs(event.end) - localWallToMs(event.start);
    endMs = startMs + Math.max(1, duration);
    endStamp = msToLocalStamp(endMs);
  }
  return {
    ...event,
    occurrenceId: `${event.id}|${startStamp}`,
    eventId: event.id,
    startStamp,
    endStamp,
    startMs,
    endMs,
  };
}

/**
 * Expand and filter events overlapping [rangeStartMs, rangeEndMs).
 * Master EXDATEs are honoured; overrides are ordinary events and naturally
 * replace the original occurrence because its start is also in the master's
 * EXDATE list.
 */
function listOccurrences(events, rangeStartMs, rangeEndMs) {
  const out = [];
  if (!Array.isArray(events)) return out;
  for (const event of events) {
    if (!event || typeof event.start !== 'string' || typeof event.end !== 'string') continue;
    try {
      for (const startStamp of occurrenceStartStamps(event, rangeEndMs)) {
        if (event.recurrence && Array.isArray(event.exdates) && event.exdates.includes(startStamp)) continue;
        const occ = occurrenceFromStart(event, startStamp);
        if (occ.endMs > rangeStartMs && occ.startMs < rangeEndMs) out.push(occ);
      }
    } catch {
      // A single corrupt record must not take down the whole calendar.
    }
  }
  out.sort((a, b) => a.startMs - b.startMs
    || (Number(b.allDay) - Number(a.allDay))
    || a.endMs - b.endMs
    || String(a.title).localeCompare(String(b.title)));
  return out;
}

module.exports = {
  MS_MINUTE,
  MS_DAY,
  FREQUENCIES,
  pad2,
  daysInMonth,
  dateKeyFromParts,
  parseDateKey,
  dateKeyToCivilMs,
  civilMsToDateKey,
  addDaysKey,
  addMonthsKey,
  weekdayOfDateKey,
  startOfWeekKey,
  daysBetweenDateKeys,
  localDateToMs,
  localWallToMs,
  normalizeTimeStamp,
  normalizeDateKey,
  msToLocalStamp,
  msToDateKey,
  todayKey,
  dateKeyOfStamp,
  addMinutesToStamp,
  startMsOfStamp,
  stampForDate,
  occurrenceStartStamps,
  occurrenceFromStart,
  listOccurrences,
};
