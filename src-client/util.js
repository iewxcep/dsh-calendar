// Pure date/format helpers shared by every calendar component. Everything is
// local-wall-clock based: the calendar stores and edits wall-clock dates, just
// like the desktop calendar it resembles. Functions are intentionally plain
// (no imports) because build.mjs concatenates the src-client files into one
// module-loader factory.

const CAL_PANEL_ID = 'calendar';
const CAL_CHANNEL = '/dsh-calendar';
const CAL_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const CAL_COLORS = ['blue', 'tomato', 'mint', 'amber', 'violet', 'rose', 'slate'];
const CAL_COLOR_LABELS = {
  blue: '海蓝', tomato: '番茄', mint: '薄荷', amber: '琥珀',
  violet: '紫藤', rose: '玫瑰', slate: '石墨',
};
// Reserved external-calendar entry points. Sync is not implemented yet; this
// metadata only drives the connection placeholders in Settings so the future
// OAuth providers have a stable, visible home. Do not advertise it as synced.
const CAL_EXTERNAL_PROVIDERS = [
  { id: 'google', name: 'Google 日历', mark: 'G', meta: 'OAuth 2.0 · 双向同步' },
  { id: 'outlook', name: 'Outlook 日历', mark: 'O', meta: 'Microsoft Graph · 双向同步' },
];
const CAL_REMINDER_PRESETS = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080];
const CAL_MAX_OCC_RANGE = 800 * 86400000;

function calPad2(n) { return String(n).padStart(2, '0'); }
function calIsDateKey(value) { return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value); }
function calParseDateKey(key) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}
function calDateFromKey(key) {
  const p = calParseDateKey(key);
  return p ? new Date(p.y, p.m - 1, p.d) : new Date(NaN);
}
function calKeyFromDate(date) {
  return `${date.getFullYear()}-${calPad2(date.getMonth() + 1)}-${calPad2(date.getDate())}`;
}
function calKeyFromMs(ms) { return calKeyFromDate(new Date(ms)); }
function calDayStartMs(key) { return calDateFromKey(key).getTime(); }
function calAddDaysKey(key, days) {
  const p = calParseDateKey(key);
  if (!p) return key;
  return calKeyFromDate(new Date(p.y, p.m - 1, p.d + days));
}
function calAddMonthsKey(key, months) {
  const p = calParseDateKey(key);
  if (!p) return key;
  const total = p.y * 12 + (p.m - 1) + months;
  const y = Math.floor(total / 12);
  const m = total - y * 12;
  const last = new Date(y, m + 1, 0).getDate();
  return `${String(y).padStart(4, '0')}-${calPad2(m + 1)}-${calPad2(Math.min(p.d, last))}`;
}
function calWeekdayOf(key) { return calDateFromKey(key).getDay(); }
function calStartOfWeekKey(key, weekStart) {
  const diff = (calWeekdayOf(key) - (weekStart === 0 ? 0 : 1) + 7) % 7;
  return calAddDaysKey(key, -diff);
}
function calDiffDays(fromKey, toKey) {
  const a = calParseDateKey(fromKey); const b = calParseDateKey(toKey);
  if (!a || !b) return NaN;
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86400000);
}
function calMonthGridKeys(cursorKey, weekStart) {
  const p = calParseDateKey(cursorKey);
  const first = `${String(p.y).padStart(4, '0')}-${calPad2(p.m)}-01`;
  const start = calStartOfWeekKey(first, weekStart);
  return Array.from({ length: 42 }, (_, i) => calAddDaysKey(start, i));
}
function calWeekKeys(cursorKey, weekStart) {
  const start = calStartOfWeekKey(cursorKey, weekStart);
  return Array.from({ length: 7 }, (_, i) => calAddDaysKey(start, i));
}
function calWeekdayName(key) { return `周${CAL_WEEKDAYS[calWeekdayOf(key)]}`; }
function calMonthLabel(key) {
  const p = calParseDateKey(key);
  return `${p.y}年${p.m}月`;
}
function calDayTitle(key) {
  const p = calParseDateKey(key);
  return `${p.y}年${p.m}月${p.d}日 ${calWeekdayName(key)}`;
}
function calWeekTitle(startKey) {
  const endKey = calAddDaysKey(startKey, 6);
  const a = calParseDateKey(startKey); const b = calParseDateKey(endKey);
  if (a.y === b.y && a.m === b.m) return `${a.y}年${a.m}月${a.d}日 – ${b.d}日`;
  if (a.y === b.y) return `${a.y}年${a.m}月${a.d}日 – ${b.m}月${b.d}日`;
  return `${a.y}年${a.m}月${a.d}日 – ${b.y}年${b.m}月${b.d}日`;
}
function calShortDate(key) {
  const p = calParseDateKey(key);
  return p ? `${p.m}月${p.d}日` : '';
}
function calRelativeDay(key, todayKey) {
  const diff = calDiffDays(todayKey, key);
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  if (diff === -1) return '昨天';
  return null;
}
function calClock(ms, timeFormat) {
  const date = new Date(ms);
  const minutes = calPad2(date.getMinutes());
  const h = date.getHours();
  if (timeFormat === '12h') {
    return `${h % 12 === 0 ? 12 : h % 12}:${minutes} ${h < 12 ? 'AM' : 'PM'}`;
  }
  return `${calPad2(h)}:${minutes}`;
}
function calHourLabel(hour, timeFormat) {
  if (timeFormat === '12h') {
    return `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? 'AM' : 'PM'}`;
  }
  return `${calPad2(hour)}:00`;
}
function calDurationLabel(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return '';
  if (minutes < 60) return `${Math.round(minutes)} 分钟`;
  if (minutes % 1440 === 0) return `${minutes / 1440} 天`;
  const hours = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return mins === 0 ? `${hours} 小时` : `${hours} 小时 ${mins} 分钟`;
}
function calLocalInputFromDate(date) {
  return `${calKeyFromDate(date)}T${calPad2(date.getHours())}:${calPad2(date.getMinutes())}`;
}
function calLocalInputFromMs(ms) { return calLocalInputFromDate(new Date(ms)); }
function calMsFromLocalInput(input) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(input || ''));
  if (!match) return NaN;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5])).getTime();
}
function calReminderLabel(minutes) {
  if (minutes === 0) return '事件发生时';
  if (minutes < 60) return `${minutes} 分钟前`;
  if (minutes % 1440 === 0) return `${minutes / 1440} 天前`;
  if (minutes % 60 === 0) return `${minutes / 60} 小时前`;
  return `${minutes} 分钟前`;
}
function calColorLabel(name) { return CAL_COLOR_LABELS[name] || CAL_COLOR_LABELS.blue; }

function calFindCalendar(calendars, id) {
  const list = Array.isArray(calendars) ? calendars : [];
  return list.find((calendar) => calendar && calendar.id === id) || null;
}
function calDefaultCalendarId(calendars, settings) {
  const list = Array.isArray(calendars) ? calendars : [];
  const wanted = settings && settings.defaultCalendarId;
  return list.some((calendar) => calendar.id === wanted) ? wanted : (list[0] ? list[0].id : 'primary');
}
function calVisibleCalendarIds(calendars) {
  const list = Array.isArray(calendars) ? calendars : [];
  return new Set(list.filter((calendar) => calendar.visible !== false).map((calendar) => calendar.id));
}
function calDuplicateForm(form) {
  // Duplicate one day later: all-day dates advance by a day, timed events by
  // 24 wall-clock hours. Recurrence is cleared so the copy is a single event.
  if (form.allDay) {
    return {
      ...form, start: calAddDaysKey(String(form.start || '').slice(0, 10), 1),
      end: calAddDaysKey(String(form.end || '').slice(0, 10), 1), recurrence: null,
    };
  }
  const startMs = calMsFromLocalInput(form.start);
  const endMs = calMsFromLocalInput(form.end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return { ...form, recurrence: null };
  return {
    ...form,
    start: calLocalInputFromMs(startMs + 24 * 60 * 60 * 1000),
    end: calLocalInputFromMs(endMs + 24 * 60 * 60 * 1000),
    recurrence: null,
  };
}

function calFormatRecurrence(rec) {
  if (!rec) return '';
  const unit = { daily: '天', weekly: '周', monthly: '个月', yearly: '年' }[rec.freq] || '天';
  const interval = Number(rec.interval) > 1 ? `${rec.interval} ` : '';
  let text = `每${interval}${unit}`;
  if (rec.freq === 'weekly' && Array.isArray(rec.daysOfWeek) && rec.daysOfWeek.length > 0) {
    text += ` ${rec.daysOfWeek.slice().sort((a, b) => a - b).map((day) => `周${CAL_WEEKDAYS[day]}`).join('、')}`;
  } else if (rec.freq === 'weekly') {
    text += ' 的同一星期';
  } else if (interval === '') {
    text = { daily: '每天', weekly: '每周', monthly: '每月', yearly: '每年' }[rec.freq] || text;
  }
  if (rec.endType === 'until' && rec.until) text += `，至 ${rec.until}`;
  if (rec.endType === 'count' && rec.count) text += `，共 ${rec.count} 次`;
  return text;
}

function calWhenLabel(occ, timeFormat, todayKey) {
  if (!occ) return '';
  if (occ.allDay) {
    const startKey = occ.startStamp.slice(0, 10);
    const endKey = calAddDaysKey(occ.endStamp.slice(0, 10), -1);
    const rel = calRelativeDay(startKey, todayKey);
    const startText = rel || `${calShortDate(startKey)} ${calWeekdayName(startKey)}`;
    if (startKey === endKey) return `${startText} · 全天`;
    return `${startText} – ${calShortDate(endKey)} ${calWeekdayName(endKey)} · 全天`;
  }
  const startKey = calKeyFromMs(occ.startMs);
  const endKey = calKeyFromMs(Math.max(occ.startMs, occ.endMs - 1));
  const rel = calRelativeDay(startKey, todayKey);
  const startText = rel || `${calShortDate(startKey)} ${calWeekdayName(startKey)}`;
  if (startKey === endKey) {
    return `${startText} · ${calClock(occ.startMs, timeFormat)}–${calClock(occ.endMs, timeFormat)}`;
  }
  return `${startText} ${calClock(occ.startMs, timeFormat)} – ${calShortDate(endKey)} ${calClock(occ.endMs, timeFormat)}`;
}

function calOccurrenceTooltip(occ, timeFormat) {
  const parts = [occ.title, calWhenLabel(occ, timeFormat, calKeyFromDate(new Date()))];
  if (occ.location) parts.push(occ.location);
  if (occ.description) parts.push(occ.description.length > 120 ? `${occ.description.slice(0, 120)}…` : occ.description);
  return parts.join('\n');
}

function calIncludedDatesInRange(startKey, endExclusiveKey, rangeStartKey, rangeEndExclusiveKey) {
  // Returns the date keys covered by [startKey, endExclusiveKey), clipped to
  // [rangeStartKey, rangeEndExclusiveKey). At most a few hundred entries.
  let key = startKey < rangeStartKey ? rangeStartKey : startKey;
  const end = endExclusiveKey > rangeEndExclusiveKey ? rangeEndExclusiveKey : endExclusiveKey;
  const out = [];
  while (key < end && out.length < 400) { out.push(key); key = calAddDaysKey(key, 1); }
  return out;
}

function calToForm(event, timeFormatIgnored) {
  // Convert a normalised event/occurrence into editor form state. For all-day
  // events the stored end is exclusive; the editor exposes an inclusive end.
  const allDay = Boolean(event.allDay);
  let start;
  let end;
  if (allDay) {
    start = String(event.start || event.startStamp || '').slice(0, 10);
    end = calAddDaysKey(String(event.end || event.endStamp || event.startStamp || '').slice(0, 10), -1);
  } else {
    start = String(event.start || event.startStamp || '').slice(0, 16);
    end = String(event.end || event.endStamp || '').slice(0, 16);
  }
  return {
    title: event.title || '',
    start, end, allDay,
    location: event.location || '',
    description: event.description || '',
    calendarId: event.calendarId || '',
    color: CAL_COLORS.includes(event.color) ? event.color : 'blue',
    reminders: Array.isArray(event.reminders) ? [...event.reminders] : [],
    recurrence: event.recurrence ? JSON.parse(JSON.stringify(event.recurrence)) : null,
  };
}

function calFormPatch(form) {
  const allDay = Boolean(form.allDay);
  const patch = {
    title: String(form.title || '').trim(),
    allDay,
    start: allDay ? form.start : `${String(form.start || '').slice(0, 16)}:00`,
    end: allDay ? calAddDaysKey(form.end, 1) : `${String(form.end || '').slice(0, 16)}:00`,
    location: String(form.location || '').trim(),
    description: String(form.description || '').trim(),
    calendarId: String(form.calendarId || '').trim(),
    reminders: [...new Set(form.reminders || [])].sort((a, b) => a - b),
    recurrence: form.recurrence ? JSON.parse(JSON.stringify(form.recurrence)) : null,
  };
  if (patch.recurrence) {
    patch.recurrence.interval = Number(patch.recurrence.interval) || 1;
    if (patch.recurrence.freq !== 'weekly') delete patch.recurrence.daysOfWeek;
    if (patch.recurrence.endType === 'until') { delete patch.recurrence.count; }
    else if (patch.recurrence.endType === 'count') { delete patch.recurrence.until; patch.recurrence.count = Number(patch.recurrence.count); }
    else { delete patch.recurrence.until; delete patch.recurrence.count; }
  }
  return patch;
}

function calValidateForm(form) {
  if (!String(form.title || '').trim()) return '请填写日程标题';
  if (!form.start || !form.end) return '请填写开始和结束日期';
  if (form.allDay) {
    if (!calIsDateKey(form.start) || !calIsDateKey(form.end)) return '全天日程需要有效的开始和结束日期';
    if (form.end < form.start) return '结束日期不能早于开始日期';
  } else {
    const startMs = calMsFromLocalInput(form.start);
    const endMs = calMsFromLocalInput(form.end);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return '请填写有效的开始和结束时间';
    if (endMs <= startMs) return '结束时间必须晚于开始时间';
  }
  if (!String(form.calendarId || '').trim()) return '请选择所属日历';
  if (!Array.isArray(form.reminders) || form.reminders.some((m) => !Number.isInteger(m) || m < 0)) return '提醒设置无效';
  const rec = form.recurrence;
  if (rec) {
    if (!['daily', 'weekly', 'monthly', 'yearly'].includes(rec.freq)) return '重复频率无效';
    if (!Number.isInteger(Number(rec.interval)) || Number(rec.interval) < 1 || Number(rec.interval) > 99) return '重复间隔必须是 1–99 的整数';
    if (rec.freq === 'weekly' && (!Array.isArray(rec.daysOfWeek) || rec.daysOfWeek.length === 0)) return '每周重复至少选择一天';
    if (rec.endType === 'until') {
      if (!calIsDateKey(rec.until)) return '请选择重复结束日期';
      if (rec.until < form.start.slice(0, 10)) return '重复结束日期不能早于开始日期';
    }
    if (rec.endType === 'count') {
      if (!Number.isInteger(Number(rec.count)) || Number(rec.count) < 1 || Number(rec.count) > 1000) return '重复次数必须是 1–1000 的整数';
    }
  }
  return '';
}

function calCompactClock(ms, timeFormat) {
  const date = new Date(ms);
  const h = date.getHours();
  const m = calPad2(date.getMinutes());
  if (timeFormat === '12h') return `${h % 12 === 0 ? 12 : h % 12}:${m}${h < 12 ? 'a' : 'p'}`;
  return `${calPad2(h)}:${m}`;
}

function calIndexOccurrencesByDay(occurrences, startKey, endExclusiveKey) {
  // Multi-day events appear in every day cell they touch. Used by the month
  // grid only; week/day views position occurrences by their real timestamps.
  const map = new Map();
  for (const occ of occurrences) {
    if (!occ || occ.startMs >= occ.endMs && !occ.allDay) continue;
    const firstKey = occ.allDay ? occ.startStamp.slice(0, 10) : calKeyFromMs(occ.startMs);
    const lastKey = occ.allDay
      ? calAddDaysKey(occ.endStamp.slice(0, 10), -1)
      : calKeyFromMs(Math.max(occ.startMs, occ.endMs - 1));
    const dates = calIncludedDatesInRange(firstKey, calAddDaysKey(lastKey, 1), startKey, endExclusiveKey);
    for (const key of dates) {
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(occ);
    }
  }
  for (const list of map.values()) {
    list.sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      if (a.startMs !== b.startMs) return a.startMs - b.startMs;
      return String(a.title).localeCompare(String(b.title));
    });
  }
  return map;
}

async function calRpcCall(connection, endpoint, payload) {
  const result = await connection.rpc.call(CAL_CHANNEL, endpoint, payload);
  if (!result || result.ok !== true) {
    const info = result && result.error ? result.error : {};
    const error = new Error(info.message || '日历服务返回了无法识别的响应');
    error.code = info.code || 'UNKNOWN';
    error.details = info.details;
    throw error;
  }
  return result.value;
}

function calErrorText(error) {
  if (!error) return '未知错误';
  return error.message || String(error);
}

function calStampToLocalMs(stamp) {
  const text = String(stamp || '');
  if (calIsDateKey(text)) return calDayStartMs(text);
  return calMsFromLocalInput(text.slice(0, 16));
}

function calOccurrenceFromEvent(event, startStamp) {
  const stamp = startStamp || event.start;
  const endStamp = event.recurrence && stamp !== event.start ? null : event.end;
  return {
    ...event,
    eventId: event.id,
    occurrenceId: `${event.id}|${stamp}`,
    startStamp: stamp,
    endStamp: endStamp || event.end,
    startMs: calStampToLocalMs(stamp),
    endMs: calStampToLocalMs(endStamp || event.end),
  };
}

let calIdCounter = 0;
function calUid(prefix) {
  calIdCounter += 1;
  return `${prefix || 'cal'}-${Date.now().toString(36)}-${calIdCounter}`;
}

function calClampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
