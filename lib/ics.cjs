'use strict';

const E = require('./engine.cjs');

const WEEKDAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const CODE_TO_WEEKDAY = Object.fromEntries(WEEKDAY_CODES.map((code, index) => [code, index]));
const COLOR_KEYS = ['blue', 'tomato', 'mint', 'amber', 'violet', 'rose', 'slate'];

function escapeText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function unescapeText(value) {
  return String(value ?? '').replace(/\\([\\;,nN])/g, (_, ch) => (ch === 'n' || ch === 'N' ? '\n' : ch));
}

function foldLine(line) {
  const chunks = [];
  let current = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (bytes + size > limit) {
      chunks.push(current);
      current = ` ${ch}`;
      bytes = 1 + size;
      limit = 75;
    } else {
      current += ch;
      bytes += size;
    }
  }
  chunks.push(current);
  return chunks.join('\r\n');
}

function utcStamp(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function compactDateKey(dateKey) {
  return dateKey.replace(/-/g, '');
}

function compactLocalStamp(stamp) {
  return stamp.replace(/[-:]/g, '');
}

function buildRrule(event) {
  const rec = event.recurrence;
  if (!rec) return null;
  let out = `FREQ=${rec.freq.toUpperCase()};INTERVAL=${rec.interval}`;
  if (rec.freq === 'weekly') {
    out += `;BYDAY=${(rec.daysOfWeek || []).map((d) => WEEKDAY_CODES[d]).filter(Boolean).join(',')}`;
  }
  if (rec.endType === 'count') out += `;COUNT=${rec.count}`;
  if (rec.endType === 'until') {
    if (event.allDay) out += `;UNTIL=${compactDateKey(rec.until)}`;
    else {
      // RFC 5545 requires UTC date-time UNTIL for timed recurrences.
      const ms = E.localWallToMs(`${rec.until}T23:59:59`);
      out += `;UNTIL=${utcStamp(ms)}`;
    }
  }
  return out;
}

function exportIcs(events, options = {}) {
  const nowMs = options.now ?? Date.now();
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DeepSeek Harness//DSH Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:DSH Calendar',
  ];
  const ordered = [...events].sort((a, b) => String(a.start).localeCompare(String(b.start)));
  for (const event of ordered) {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${event.id}@dsh-calendar`);
    lines.push(`DTSTAMP:${utcStamp(nowMs)}`);
    if (event.createdAt) lines.push(`CREATED:${utcStamp(Date.parse(event.createdAt))}`);
    if (event.updatedAt) lines.push(`LAST-MODIFIED:${utcStamp(Date.parse(event.updatedAt))}`);
    if (event.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${compactDateKey(event.start)}`);
      lines.push(`DTEND;VALUE=DATE:${compactDateKey(event.end)}`);
    } else {
      lines.push(`DTSTART:${compactLocalStamp(event.start)}`);
      lines.push(`DTEND:${compactLocalStamp(event.end)}`);
    }
    lines.push(`SUMMARY:${escapeText(event.title)}`);
    if (event.description) lines.push(`DESCRIPTION:${escapeText(event.description)}`);
    if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
    if (COLOR_KEYS.includes(event.color)) lines.push(`X-DSH-COLOR:${event.color}`);
    const rrule = buildRrule(event);
    if (rrule) lines.push(`RRULE:${rrule}`);
    if (event.recurrence && Array.isArray(event.exdates) && event.exdates.length > 0) {
      const values = event.exdates.map((stamp) => (event.allDay ? compactDateKey(stamp) : compactLocalStamp(stamp)));
      lines.push(`${event.allDay ? 'EXDATE;VALUE=DATE' : 'EXDATE'}:${values.join(',')}`);
    }
    for (const offset of Array.isArray(event.reminders) ? event.reminders : []) {
      lines.push('BEGIN:VALARM');
      lines.push('ACTION:DISPLAY');
      lines.push(`TRIGGER:-PT${offset}M`);
      lines.push(`DESCRIPTION:${escapeText(event.title)}`);
      lines.push('END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

function parseHeader(line) {
  let inQuotes = false;
  let colon = -1;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ':' && !inQuotes) { colon = i; break; }
  }
  if (colon < 0) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const segments = [];
  let current = '';
  inQuotes = false;
  for (const ch of head) {
    if (ch === '"') { inQuotes = !inQuotes; current += ch; } else if (ch === ';' && !inQuotes) { segments.push(current); current = ''; } else current += ch;
  }
  segments.push(current);
  const name = segments[0].trim().toUpperCase();
  const params = {};
  for (const segment of segments.slice(1)) {
    const eq = segment.indexOf('=');
    if (eq < 0) continue;
    const key = segment.slice(0, eq).trim().toUpperCase();
    let val = segment.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    params[key] = val;
  }
  return { name, params, value };
}

function parseComponents(text) {
  if (typeof text !== 'string') throw new TypeError('ICS 必须是文本');
  const rawLines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const unfolded = [];
  for (const line of rawLines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else if (line.length > 0) unfolded.push(line);
  }
  const root = { type: 'ROOT', props: [], children: [] };
  const stack = [root];
  for (const line of unfolded) {
    const prop = parseHeader(line);
    if (!prop) continue;
    if (prop.name === 'BEGIN') {
      const component = { type: prop.value.trim().toUpperCase(), props: [], children: [] };
      stack[stack.length - 1].children.push(component);
      stack.push(component);
    } else if (prop.name === 'END') {
      const wanted = prop.value.trim().toUpperCase();
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i].type === wanted) { stack.length = i; break; }
      }
    } else {
      stack[stack.length - 1].props.push(prop);
    }
  }
  const calendars = root.children.filter((child) => child.type === 'VCALENDAR');
  if (calendars.length === 0) throw new Error('不是有效的 ICS 文件：缺少 VCALENDAR');
  return calendars;
}

function propOf(component, name) {
  return component.props.find((prop) => prop.name === name) || null;
}

function propsOf(component, name) {
  return component.props.filter((prop) => prop.name === name);
}

function parseDurationMs(value) {
  const match = /^(-?)P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(value || '').trim().toUpperCase());
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  const weeks = Number(match[2] || 0);
  const days = Number(match[3] || 0);
  const hours = Number(match[4] || 0);
  const minutes = Number(match[5] || 0);
  const seconds = Number(match[6] || 0);
  const ms = sign * (((weeks * 7 + days) * 24 + hours) * 3600 + minutes * 60 + seconds) * 1000;
  return Number.isFinite(ms) ? ms : null;
}

function wallPartsFromCompact(value) {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2}))?(Z)?$/.exec(value);
  if (!match) return null;
  return {
    y: Number(match[1]), m: Number(match[2]), d: Number(match[3]),
    h: Number(match[4] || 0), min: Number(match[5] || 0), s: Number(match[6] || 0),
    utc: Boolean(match[7]), hasTime: Boolean(match[4] !== undefined),
  };
}

function zonedWallToUtcMs(wallMs, timeZone) {
  let format;
  try {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
  } catch { return null; }
  const read = (ms) => {
    const parts = {};
    for (const part of format.formatToParts(new Date(ms))) parts[part.type] = part.value;
    const hour = Number(parts.hour === '24' ? '0' : parts.hour);
    return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), hour, Number(parts.minute), Number(parts.second));
  };
  let guess = wallMs;
  for (let i = 0; i < 4; i += 1) {
    const shown = read(guess);
    const next = wallMs - (shown - guess);
    if (next === guess) break;
    guess = next;
  }
  return read(guess) === wallMs ? guess : null;
}

/**
 * Interpret an ICS date/date-time property in the local wall clock used by the
 * calendar store. Returns `{ value, dateKey }` or throws with a readable text.
 */
function resolveIcsDate(prop) {
  const value = String(prop.value || '').trim();
  const parts = wallPartsFromCompact(value);
  if (!parts) throw new Error(`无法识别的日期：${value}`);
  const dateOnly = !parts.hasTime || String(prop.params.VALUE || '').toUpperCase() === 'DATE';
  const dateKey = E.dateKeyFromParts(parts.y, parts.m, parts.d);
  // Validate the calendar date (daysInMonth etc.).
  E.parseDateKey(dateKey);
  if (dateOnly) return { value: dateKey, dateKey, allDay: true };
  const wall = { y: parts.y, m: parts.m, d: parts.d, h: parts.h, min: parts.min, s: parts.s };
  if (parts.utc) {
    const ms = Date.UTC(wall.y, wall.m - 1, wall.d, wall.h, wall.min, wall.s);
    return { value: E.msToLocalStamp(ms), dateKey: E.msToDateKey(ms), allDay: false };
  }
  if (prop.params.TZID) {
    const tz = String(prop.params.TZID).replace(/^\/+/, '');
    const wallMs = Date.UTC(wall.y, wall.m - 1, wall.d, wall.h, wall.min, wall.s);
    const utcMs = zonedWallToUtcMs(wallMs, tz);
    if (utcMs !== null) {
      return { value: E.msToLocalStamp(utcMs), dateKey: E.msToDateKey(utcMs), allDay: false };
    }
  }
  const stamp = `${dateKey}T${E.pad2(wall.h)}:${E.pad2(wall.min)}:${E.pad2(wall.s)}`;
  return { value: stamp, dateKey, allDay: false };
}

function parseRrule(value, startDateKey, allDay, warnings, label) {
  const parts = {};
  for (const segment of String(value).split(';')) {
    const eq = segment.indexOf('=');
    if (eq < 0) continue;
    const key = segment.slice(0, eq).trim().toUpperCase();
    const val = segment.slice(eq + 1).trim();
    parts[key] = val;
  }
  const freq = String(parts.FREQ || '').toLowerCase();
  if (!E.FREQUENCIES.includes(freq)) { warnings.push(`${label}：不支持的重复频率 ${parts.FREQ || '(空)'}，按单次日程导入`); return null; }
  let interval = parts.INTERVAL === undefined ? 1 : Number(parts.INTERVAL);
  if (!Number.isInteger(interval) || interval < 1) interval = 1;
  if (interval > 99) { warnings.push(`${label}：重复间隔超过 99，已按 99 导入`); interval = 99; }
  const rec = { freq, interval, endType: 'never' };
  if (freq === 'weekly') {
    rec.daysOfWeek = parts.BYDAY
      ? parts.BYDAY.split(',').map((code) => CODE_TO_WEEKDAY[code.replace(/^[+-]?\d+/, '').toUpperCase()]).filter((v) => v !== undefined)
      : [E.weekdayOfDateKey(startDateKey)];
  }
  if (parts.COUNT !== undefined) {
    const count = Number(parts.COUNT);
    if (Number.isInteger(count) && count >= 1) {
      rec.endType = 'count';
      rec.count = Math.min(count, 1000);
      if (count > 1000) warnings.push(`${label}：重复次数超过 1000，已截断为 1000`);
    } else warnings.push(`${label}：无效的 COUNT，已忽略重复结束次数`);
  } else if (parts.UNTIL !== undefined) {
    try {
      const until = resolveIcsDate({ value: parts.UNTIL, params: {} });
      const untilKey = until.dateKey;
      if (untilKey >= startDateKey) { rec.endType = 'until'; rec.until = untilKey; } else warnings.push(`${label}：UNTIL 早于开始日期，重复规则已忽略`);
    } catch { warnings.push(`${label}：无法解析 UNTIL=${parts.UNTIL}，已忽略重复结束时间`); }
  }
  const advanced = ['BYDAY', 'BYMONTHDAY', 'BYYEARDAY', 'BYWEEKNO', 'BYSETPOS'];
  const ignoredAdvanced = advanced.filter((key) => parts[key] !== undefined && !(freq === 'weekly' && key === 'BYDAY'));
  if (ignoredAdvanced.length > 0) {
    warnings.push(`${label}：仅支持按开始日的日/月/年重复，以及按星期的规则；已忽略 ${ignoredAdvanced.join('/')}`);
  }
  const known = new Set(['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'WKST', 'BYMONTH', ...advanced]);
  const unknown = Object.keys(parts).filter((key) => !known.has(key));
  if (unknown.length > 0) warnings.push(`${label}：已忽略不支持的 RRULE 参数 ${unknown.join('/')}`);
  // Validate through the canonical normaliser so unsupported combinations fail
  // in the same way as RPC/tool input.
  return rec;
}

function parseIcs(text, options = {}) {
  const warnings = [];
  const calendars = parseComponents(text);
  const loaded = [];
  let skipped = 0;
  for (const calendar of calendars) {
    for (const component of calendar.children.filter((c) => c.type === 'VEVENT')) {
      const summary = unescapeText(propOf(component, 'SUMMARY')?.value || '').trim();
      const label = summary || '未命名日程';
      try {
        const dtstartProp = propOf(component, 'DTSTART');
        if (!dtstartProp) throw new Error('缺少 DTSTART');
        const start = resolveIcsDate(dtstartProp);
        const dtendProp = propOf(component, 'DTEND');
        const durationProp = propOf(component, 'DURATION');
        let end;
        if (dtendProp) end = resolveIcsDate(dtendProp);
        else if (durationProp) {
          const ms = parseDurationMs(durationProp.value);
          if (ms === null || ms < 0) throw new Error('无效的 DURATION');
          if (start.allDay) {
            const days = Math.max(1, Math.round(ms / E.MS_DAY));
            end = { value: E.addDaysKey(start.value, days), allDay: true };
          } else end = { value: E.msToLocalStamp(E.localWallToMs(start.value) + ms), allDay: false };
        } else {
          if (start.allDay) end = { value: E.addDaysKey(start.value, 1), allDay: true };
          else { end = { value: E.msToLocalStamp(E.localWallToMs(start.value) + 3600000), allDay: false }; warnings.push(`${label}：缺少 DTEND，已按 1 小时导入`); }
        }
        if (start.allDay !== end.allDay) throw new Error('DTSTART 与 DTEND 的全天/定时类型不一致');
        const rruleProp = propOf(component, 'RRULE');
        const recurrence = rruleProp ? parseRrule(rruleProp.value, start.value.slice(0, 10), start.allDay, warnings, label) : null;
        const exdates = [];
        for (const exProp of propsOf(component, 'EXDATE')) {
          for (const piece of String(exProp.value).split(',')) {
            if (!piece.trim()) continue;
            try {
              const ex = resolveIcsDate({ value: piece.trim(), params: exProp.params });
              if (start.allDay) exdates.push(ex.value);
              else exdates.push(`${ex.value.slice(0, 10)}${start.value.slice(10)}`);
            } catch { warnings.push(`${label}：无法解析 EXDATE=${piece}，已忽略`); }
          }
        }
        const reminders = [];
        for (const alarm of component.children.filter((c) => c.type === 'VALARM')) {
          const action = propOf(alarm, 'ACTION')?.value;
          const triggerProp = propOf(alarm, 'TRIGGER');
          if (!triggerProp) continue;
          if (action && action.toUpperCase() !== 'DISPLAY' && action.toUpperCase() !== 'AUDIO' && action.toUpperCase() !== 'NONE') continue;
          if (String(triggerProp.params.RELATED || '').toUpperCase() === 'END') { warnings.push(`${label}：不支持“结束前提醒”，已忽略该提醒`); continue; }
          const ms = parseDurationMs(triggerProp.value);
          if (ms === null) { warnings.push(`${label}：无法解析 TRIGGER=${triggerProp.value}，已忽略该提醒`); continue; }
          if (ms > 0) { warnings.push(`${label}：不支持“开始后提醒”，已忽略该提醒`); continue; }
          const minutes = Math.round(-ms / E.MS_MINUTE);
          if (minutes <= 20160) reminders.push(minutes);
        }
        const candidate = {
          title: summary || '未命名日程',
          start: start.value,
          end: end.value,
          allDay: start.allDay,
          description: unescapeText(propOf(component, 'DESCRIPTION')?.value || '').trim(),
          location: unescapeText(propOf(component, 'LOCATION')?.value || '').trim(),
          color: COLOR_KEYS.includes(String(propOf(component, 'X-DSH-COLOR')?.value || '').trim()) ? String(propOf(component, 'X-DSH-COLOR').value).trim() : 'blue',
          recurrence,
          exdates: recurrence ? exdates : [],
          reminders: [...new Set(reminders)].sort((a, b) => a - b),
          uid: propOf(component, 'UID')?.value || undefined,
        };
        const ridProp = propOf(component, 'RECURRENCE-ID');
        if (ridProp) {
          const rid = resolveIcsDate(ridProp);
          // RECURRENCE-ID names the ORIGINAL occurrence in the master series.
          // Keep only its local date; the master's start time is joined below.
          candidate._recurrenceIdDate = rid.dateKey;
        }
        loaded.push(candidate);
      } catch (error) {
        skipped += 1;
        warnings.push(`${label}：${error.message}`);
      }
    }
  }

  // Fold RECURRENCE-ID overrides into the model: exclude the original instance
  // from its master series and import the override as a standalone event.
  const byUid = new Map();
  for (const candidate of loaded) {
    if (!candidate.uid || candidate._recurrenceIdDate) continue;
    if (!byUid.has(candidate.uid)) byUid.set(candidate.uid, candidate);
    if (candidate.recurrence) byUid.set(`${candidate.uid}#master`, candidate);
  }
  const usedMaster = new Set();
  for (const candidate of loaded) {
    if (!candidate._recurrenceIdDate) continue;
    const master = byUid.get(candidate.uid) || byUid.get(`${candidate.uid}#master`);
    if (master && master.recurrence) {
      const recurrenceId = master.allDay
        ? candidate._recurrenceIdDate
        : `${candidate._recurrenceIdDate}${master.start.slice(10)}`;
      master.exdates = [...new Set([...(master.exdates || []), recurrenceId])].sort();
      candidate.recurrence = null;
      candidate.exdates = [];
      candidate.uid = `${candidate.uid}#override-${recurrenceId}`;
      if (!usedMaster.has(master.uid)) usedMaster.add(master.uid);
    }
    delete candidate._recurrenceIdDate;
  }
  for (const candidate of loaded) delete candidate._recurrenceIdDate;

  return { candidates: loaded, warnings, skipped };
}

module.exports = { exportIcs, parseIcs, escapeText, unescapeText, foldLine, parseDurationMs };
