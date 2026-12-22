'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const E = require('./engine.cjs');

const COLORS = ['blue', 'tomato', 'mint', 'amber', 'violet', 'rose', 'slate'];
const STORE_VERSION = 2;
const DEFAULT_CALENDAR = Object.freeze({
  id: 'primary',
  name: '我的日历',
  color: 'blue',
  visible: true,
});
const GRACE_MS = 30 * E.MS_MINUTE;
const MAX_REMINDER_MINUTES = 20160; // 14 days
const MAX_EVENTS = 5000;
const MAX_TIMED_SPAN_MS = 3660 * E.MS_DAY;

class CalendarError extends Error {
  constructor(code, message, details = {}, status = 400) {
    super(message);
    this.name = 'CalendarError';
    this.code = code;
    this.details = details;
    this.status = status;
  }
}

const DEFAULT_SETTINGS = Object.freeze({
  defaultReminders: [10],
  defaultDuration: 60,
  weekStart: 1,
  timeFormat: '24h',
  defaultCalendarId: 'primary',
});

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function defaults() {
  return {
    version: STORE_VERSION,
    events: [],
    calendars: [{ ...DEFAULT_CALENDAR }],
    settings: { ...DEFAULT_SETTINGS, defaultReminders: [...DEFAULT_SETTINGS.defaultReminders] },
    reminderState: {},
  };
}

function asString(value, field, maxLength) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new CalendarError('INVALID_INPUT', `${field} 必须是字符串`);
  const trimmed = value.trim();
  if (trimmed.length > maxLength) throw new CalendarError('INVALID_INPUT', `${field} 不能超过 ${maxLength} 个字符`);
  return trimmed;
}

function normalizeReminders(value) {
  if (!Array.isArray(value)) throw new CalendarError('INVALID_INPUT', 'reminders 必须是分钟数数组');
  if (value.length > 10) throw new CalendarError('INVALID_INPUT', '最多设置 10 个提醒');
  const out = new Set();
  for (const raw of value) {
    const minutes = Number(raw);
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_REMINDER_MINUTES) {
      throw new CalendarError('INVALID_INPUT', `提醒分钟数必须是 0–${MAX_REMINDER_MINUTES} 的整数`);
    }
    out.add(minutes);
  }
  return [...out].sort((a, b) => a - b);
}

function normalizeWeekDays(value) {
  if (!Array.isArray(value)) throw new CalendarError('INVALID_INPUT', 'daysOfWeek 必须是 0–6 的数组（0 为周日）');
  const set = new Set();
  for (const raw of value) {
    if (!Number.isInteger(raw) || raw < 0 || raw > 6) {
      throw new CalendarError('INVALID_INPUT', 'daysOfWeek 必须是 0–6 的整数（0 为周日）');
    }
    set.add(raw);
  }
  return [...set].sort((a, b) => a - b);
}

function normalizeRecurrence(rec, startDate) {
  if (rec === null || rec === undefined) return null;
  if (!isPlainObject(rec)) throw new CalendarError('INVALID_INPUT', 'recurrence 必须是对象或 null');
  if (!E.FREQUENCIES.includes(rec.freq)) {
    throw new CalendarError('INVALID_INPUT', '重复频率 freq 必须是 daily / weekly / monthly / yearly');
  }
  const interval = rec.interval === undefined || rec.interval === null ? 1 : Number(rec.interval);
  if (!Number.isInteger(interval) || interval < 1 || interval > 99) {
    throw new CalendarError('INVALID_INPUT', '重复间隔 interval 必须是 1–99 的整数');
  }
  let endType = rec.endType === undefined || rec.endType === null ? 'never' : rec.endType;
  if (!['never', 'until', 'count'].includes(endType)) {
    throw new CalendarError('INVALID_INPUT', 'endType 必须是 never / until / count');
  }
  const out = { freq: rec.freq, interval, endType };
  if (rec.freq === 'weekly') {
    const days = normalizeWeekDays(rec.daysOfWeek === undefined || rec.daysOfWeek === null ? [] : rec.daysOfWeek);
    out.daysOfWeek = days.length > 0 ? days : [E.weekdayOfDateKey(startDate)];
  }
  if (endType === 'until') {
    const until = E.normalizeDateKey(rec.until);
    if (!until) throw new CalendarError('INVALID_INPUT', '重复结束日期 until 必须是 YYYY-MM-DD');
    if (until < startDate) throw new CalendarError('INVALID_INPUT', '重复结束日期不能早于开始日期');
    out.until = until;
  } else if (endType === 'count') {
    const count = Number(rec.count);
    if (!Number.isInteger(count) || count < 1 || count > 1000) {
      throw new CalendarError('INVALID_INPUT', '重复次数 count 必须是 1–1000 的整数');
    }
    out.count = count;
  }
  return out;
}

function normalizeExdates(value, start, allDay, recurring) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new CalendarError('INVALID_INPUT', 'exdates 必须是数组');
  if (value.length > 1500) throw new CalendarError('INVALID_INPUT', 'exdates 过多');
  if (!recurring) return [];
  const startDate = start.slice(0, 10);
  const timePart = allDay ? '' : start.slice(10);
  const out = new Set();
  for (const raw of value) {
    if (typeof raw !== 'string') throw new CalendarError('INVALID_INPUT', 'exdates 元素必须是字符串');
    const stamp = allDay ? E.normalizeDateKey(raw) : E.normalizeTimeStamp(raw);
    if (!stamp || (allDay && stamp.length !== 10)) throw new CalendarError('INVALID_INPUT', `无效的 exdate：${raw}`);
    const dateKey = stamp.slice(0, 10);
    if (dateKey < startDate) continue;
    if (!allDay && stamp.slice(10) !== timePart) continue;
    out.add(allDay ? dateKey : `${dateKey}${timePart}`);
  }
  return [...out].sort();
}

function normalizeCalendarRecord(input) {
  if (!isPlainObject(input)) throw new CalendarError('INVALID_INPUT', '日历必须是对象');
  const id = asString(input.id, '日历 id', 200);
  if (!id) throw new CalendarError('INVALID_INPUT', '日历 id 不能为空');
  const name = asString(input.name, '日历名称', 100);
  if (!name) throw new CalendarError('INVALID_INPUT', '日历名称不能为空');
  const color = input.color === undefined || input.color === null ? 'blue' : input.color;
  if (!COLORS.includes(color)) throw new CalendarError('INVALID_INPUT', `日历颜色必须是 ${COLORS.join(' / ')} 之一`);
  return { id, name, color, visible: input.visible !== false };
}

/**
 * Normalise and validate a complete event candidate. Throws CalendarError.
 * `base` carries server-managed fields such as id/createdAt.
 */
function normalizeEvent(input, settings, calendars) {
  if (!isPlainObject(input)) throw new CalendarError('INVALID_INPUT', '事件必须是对象');
  const title = asString(input.title, '标题', 200);
  if (!title) throw new CalendarError('INVALID_INPUT', '标题不能为空');
  const description = asString(input.description, '描述', 10000);
  const location = asString(input.location, '地点', 500);
  // The calendar is the source of truth for an event's default colour. An
  // explicit colour is still accepted for API compatibility / event overrides.
  const availableCalendars = Array.isArray(calendars) && calendars.length > 0 ? calendars : [DEFAULT_CALENDAR];
  let calendarId = input.calendarId;
  if (calendarId === undefined || calendarId === null || calendarId === '') {
    calendarId = settings && settings.defaultCalendarId ? settings.defaultCalendarId : DEFAULT_CALENDAR.id;
  }
  if (typeof calendarId !== 'string') throw new CalendarError('INVALID_INPUT', 'calendarId 必须是字符串');
  const calendar = availableCalendars.find((item) => item.id === calendarId);
  if (!calendar) throw new CalendarError('INVALID_INPUT', `所属日历不存在：${calendarId}`);
  let color = calendar.color;
  if (input.color !== undefined && input.color !== null) {
    if (!COLORS.includes(input.color)) {
      throw new CalendarError('INVALID_INPUT', `color 必须是 ${COLORS.join(' / ')} 之一`);
    }
    color = input.color;
  }
  if (!COLORS.includes(color)) {
    throw new CalendarError('INVALID_INPUT', `color 必须是 ${COLORS.join(' / ')} 之一`);
  }
  const allDay = Boolean(input.allDay);
  let start;
  let end;
  if (allDay) {
    start = E.normalizeDateKey(input.start);
    end = E.normalizeDateKey(input.end);
    if (!start || !end) throw new CalendarError('INVALID_INPUT', '全天事件需要 YYYY-MM-DD 格式的起止日期（结束日期不包含在内）');
    const span = E.daysBetweenDateKeys(start, end);
    if (span < 1) throw new CalendarError('INVALID_INPUT', '结束日期必须晚于开始日期');
    if (span > 3660) throw new CalendarError('INVALID_INPUT', '事件跨度不能超过 10 年');
  } else {
    start = E.normalizeTimeStamp(input.start);
    end = E.normalizeTimeStamp(input.end);
    if (!start || !end) throw new CalendarError('INVALID_INPUT', '定时事件需要有效的本地起止时间（YYYY-MM-DDTHH:mm）');
    const span = E.localWallToMs(end) - E.localWallToMs(start);
    if (span <= 0) throw new CalendarError('INVALID_INPUT', '结束时间必须晚于开始时间');
    if (span > MAX_TIMED_SPAN_MS) throw new CalendarError('INVALID_INPUT', '事件跨度不能超过 10 年');
  }
  const recurrence = normalizeRecurrence(input.recurrence, start.slice(0, 10));
  const reminders = input.reminders === undefined || input.reminders === null
    ? (allDay ? [] : [...settings.defaultReminders])
    : normalizeReminders(input.reminders);
  const exdates = normalizeExdates(input.exdates, start, allDay, Boolean(recurrence));
  const nowIso = new Date().toISOString();
  const out = {
    id: typeof input.id === 'string' && input.id ? input.id : crypto.randomUUID(),
    calendarId,
    title,
    start,
    end,
    allDay,
    description,
    location,
    color,
    recurrence,
    reminders,
    exdates,
    createdAt: typeof input.createdAt === 'string' ? input.createdAt : nowIso,
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : nowIso,
  };
  if (typeof input.uid === 'string' && input.uid) out.uid = input.uid.slice(0, 500);
  if (typeof input.parentId === 'string' && input.parentId) out.parentId = input.parentId;
  if (typeof input.originalStart === 'string' && input.originalStart) out.originalStart = input.originalStart;
  return out;
}

function normalizeSettingsPatch(current, patch) {
  if (!isPlainObject(patch)) throw new CalendarError('INVALID_INPUT', '设置必须是对象');
  const next = { ...current, defaultReminders: [...current.defaultReminders] };
  if (patch.defaultReminders !== undefined) next.defaultReminders = normalizeReminders(patch.defaultReminders);
  if (patch.defaultDuration !== undefined) {
    const n = Number(patch.defaultDuration);
    if (!Number.isInteger(n) || n < 5 || n > 720) {
      throw new CalendarError('INVALID_INPUT', '默认时长必须是 5–720 分钟的整数');
    }
    next.defaultDuration = n;
  }
  if (patch.weekStart !== undefined) {
    if (patch.weekStart !== 0 && patch.weekStart !== 1) throw new CalendarError('INVALID_INPUT', 'weekStart 只能是 0（周日）或 1（周一）');
    next.weekStart = patch.weekStart;
  }
  if (patch.timeFormat !== undefined) {
    if (patch.timeFormat !== '24h' && patch.timeFormat !== '12h') throw new CalendarError('INVALID_INPUT', 'timeFormat 只能是 24h 或 12h');
    next.timeFormat = patch.timeFormat;
  }
  if (patch.defaultCalendarId !== undefined) {
    const id = asString(patch.defaultCalendarId, '默认日历', 200);
    if (!id) throw new CalendarError('INVALID_INPUT', '默认日历 id 不能为空');
    next.defaultCalendarId = id;
  }
  return next;
}

class CalendarStore {
  constructor(options = {}) {
    // The Host process may not inherit DSH_PROFILE_DIR (that variable is mainly
    // injected into tool shells), so key storage off DSH_HOME, which both the
    // Host and shells share. A caller can still pass an explicit dataDir.
    this.dataDir = options.dataDir || path.join(
      process.env.DSH_HOME || path.join(os.homedir(), '.dsh'),
      'data', 'dsh-calendar',
    );
    this.file = path.join(this.dataDir, 'calendar.json');
    this.now = typeof options.now === 'function' ? options.now : Date.now;
    this.state = defaults();
    this._saveChain = Promise.resolve();
    this._loaded = false;
    this.lastLoadWarning = null;
  }

  async init() {
    if (this._loaded) return;
    await fsp.mkdir(this.dataDir, { recursive: true });
    let raw = null;
    try {
      raw = await fsp.readFile(this.file, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw);
        if (!isPlainObject(parsed) || !Array.isArray(parsed.events)) throw new Error('日历文件结构无效');
        let settings = parsed.settings && isPlainObject(parsed.settings)
          ? normalizeSettingsPatch({ ...DEFAULT_SETTINGS, defaultReminders: [...DEFAULT_SETTINGS.defaultReminders] }, parsed.settings)
          : { ...DEFAULT_SETTINGS, defaultReminders: [...DEFAULT_SETTINGS.defaultReminders] };
        // v1 files have no calendars. Migrate them to a primary calendar.
        let needsMigration = parsed.version !== STORE_VERSION || !Array.isArray(parsed.calendars);
        const calendars = [];
        if (Array.isArray(parsed.calendars)) {
          for (const rawCalendar of parsed.calendars) {
            try {
              const calendar = normalizeCalendarRecord(rawCalendar);
              if (!calendars.some((item) => item.id === calendar.id)) calendars.push(calendar);
            } catch (error) {
              this.lastLoadWarning = `已跳过无效日历：${error.message}`;
            }
          }
        }
        if (calendars.length === 0) calendars.push({ ...DEFAULT_CALENDAR });
        let defaultCalendarId = settings.defaultCalendarId;
        if (!calendars.some((item) => item.id === defaultCalendarId)) {
          defaultCalendarId = calendars.some((item) => item.id === DEFAULT_CALENDAR.id)
            ? DEFAULT_CALENDAR.id
            : calendars[0].id;
          settings = { ...settings, defaultCalendarId };
          needsMigration = true;
        }
        const reminderState = isPlainObject(parsed.reminderState) ? parsed.reminderState : {};
        const events = [];
        for (const event of parsed.events) {
          try {
            const normalized = normalizeEvent(event, settings, calendars);
            if (!event.calendarId) needsMigration = true;
            events.push(normalized);
          } catch (error) {
            this.lastLoadWarning = `已跳过无效事件：${error.message}`;
          }
        }
        this.state = { version: STORE_VERSION, events, calendars, settings, reminderState };
        this._loaded = true;
        if (needsMigration) await this._save();
      } catch (error) {
        const backup = `${this.file}.corrupt-${Date.now()}`;
        try { await fsp.rename(this.file, backup); } catch { /* best effort */ }
        this.lastLoadWarning = `日历文件损坏，已备份到 ${backup} 并重新开始：${error.message}`;
        this._loaded = true;
      }
    } else {
      this._loaded = true;
    }
  }

  _snapshot() {
    return JSON.parse(JSON.stringify({
      version: STORE_VERSION,
      events: this.state.events,
      calendars: this.state.calendars,
      settings: this.state.settings,
      reminderState: this.state.reminderState,
    }));
  }

  async _atomicWrite(text) {
    await fsp.mkdir(this.dataDir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    await fsp.writeFile(tmp, text, 'utf8');
    await fsp.rename(tmp, this.file);
  }

  /** Serialised writes: each caller gets a promise for its own persisted snapshot. */
  _save() {
    const text = `${JSON.stringify(this._snapshot(), null, 2)}\n`;
    const run = this._saveChain.then(() => this._atomicWrite(text));
    this._saveChain = run.then(() => undefined, () => undefined);
    return run;
  }

  async flush() {
    await this._saveChain;
  }

  getSnapshot(nowMs = this.now()) {
    const snapshot = this._snapshot();
    return { ...snapshot, now: nowMs };
  }

  getEvents() {
    return this._snapshot().events;
  }

  getCalendars() {
    return this._snapshot().calendars;
  }

  getSettings() {
    return { ...this.state.settings, defaultReminders: [...this.state.settings.defaultReminders] };
  }

  _find(id) {
    const event = this.state.events.find((item) => item.id === id);
    if (!event) throw new CalendarError('NOT_FOUND', `找不到事件：${id}`, { id }, 404);
    return event;
  }

  _findCalendar(id) {
    const calendar = this.state.calendars.find((item) => item.id === id);
    if (!calendar) throw new CalendarError('NOT_FOUND', `找不到日历：${id}`, { id }, 404);
    return calendar;
  }

  _normalizeCalendarFields(input, ignoreId) {
    if (!isPlainObject(input)) throw new CalendarError('INVALID_INPUT', '日历必须是对象');
    let name;
    if (input.name !== undefined) {
      name = asString(input.name, '日历名称', 100);
      if (!name) throw new CalendarError('INVALID_INPUT', '日历名称不能为空');
      const lower = name.toLowerCase();
      if (this.state.calendars.some((item) => item.id !== ignoreId && item.name.toLowerCase() === lower)) {
        throw new CalendarError('CONFLICT', `已存在同名日历：${name}`, { name }, 409);
      }
    }
    let color;
    if (input.color !== undefined) {
      if (!COLORS.includes(input.color)) {
        throw new CalendarError('INVALID_INPUT', `日历颜色必须是 ${COLORS.join(' / ')} 之一`);
      }
      color = input.color;
    }
    let visible;
    if (input.visible !== undefined) {
      if (typeof input.visible !== 'boolean') throw new CalendarError('INVALID_INPUT', 'visible 必须是布尔值');
      visible = input.visible;
    }
    return { name, color, visible };
  }

  async createCalendar(input) {
    const fields = this._normalizeCalendarFields(input, null);
    if (!fields.name) throw new CalendarError('INVALID_INPUT', '日历名称不能为空');
    const calendar = {
      id: `cal_${crypto.randomUUID()}`,
      name: fields.name,
      color: fields.color || COLORS[this.state.calendars.length % COLORS.length],
      visible: fields.visible === undefined ? true : fields.visible,
    };
    this.state.calendars.push(calendar);
    await this._save();
    return { calendar: JSON.parse(JSON.stringify(calendar)), calendars: this.getCalendars(), now: this.now() };
  }

  async updateCalendar(id, patch) {
    if (!isPlainObject(patch)) throw new CalendarError('INVALID_INPUT', 'patch 必须是对象');
    const target = this._findCalendar(id);
    const fields = this._normalizeCalendarFields(patch, id);
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    if (fields.name !== undefined) target.name = fields.name;
    if (fields.visible !== undefined) target.visible = fields.visible;
    let updatedEvents = 0;
    if (fields.color !== undefined && fields.color !== target.color) {
      target.color = fields.color;
      for (const event of this.state.events) {
        if (event.calendarId === target.id) {
          event.color = target.color;
          event.updatedAt = nowIso;
          updatedEvents += 1;
        }
      }
    }
    await this._save();
    return {
      calendar: JSON.parse(JSON.stringify(target)),
      calendars: this.getCalendars(),
      updatedEvents,
      now: nowMs,
    };
  }

  async setDefaultCalendar(id) {
    const target = this._findCalendar(id);
    this.state.settings.defaultCalendarId = target.id;
    await this._save();
    return { settings: this.getSettings(), calendars: this.getCalendars(), now: this.now() };
  }

  async deleteCalendar(id) {
    const target = this._findCalendar(id);
    if (target.id === this.state.settings.defaultCalendarId) {
      throw new CalendarError('PROTECTED_CALENDAR', '默认日历不能删除；请先把其他日历设为默认', { id }, 409);
    }
    if (this.state.calendars.length <= 1) {
      throw new CalendarError('PROTECTED_CALENDAR', '至少需要保留一个日历', { id }, 409);
    }
    const removedIds = new Set(this.state.events.filter((event) => event.calendarId === id).map((event) => event.id));
    let grew = true;
    while (grew) {
      grew = false;
      for (const event of this.state.events) {
        if (!removedIds.has(event.id) && event.parentId && removedIds.has(event.parentId)) {
          removedIds.add(event.id);
          grew = true;
        }
      }
    }
    this.state.events = this.state.events.filter((event) => !removedIds.has(event.id));
    this.state.calendars = this.state.calendars.filter((item) => item.id !== id);
    this._pruneReminderState();
    await this._save();
    return {
      deleted: 'calendar',
      calendarId: id,
      deletedEvents: removedIds.size,
      calendars: this.getCalendars(),
      now: this.now(),
    };
  }

  _ensureCapacity(extra = 1) {
    if (this.state.events.length + extra > MAX_EVENTS) {
      throw new CalendarError('LIMIT', `最多保存 ${MAX_EVENTS} 个事件`, {}, 409);
    }
  }

  async createEvent(input) {
    const draft = normalizeEvent(
      { ...input, id: undefined, createdAt: undefined, updatedAt: undefined },
      this.state.settings,
      this.state.calendars,
    );
    this._ensureCapacity();
    const nowIso = new Date(this.now()).toISOString();
    draft.createdAt = nowIso;
    draft.updatedAt = nowIso;
    this.state.events.push(draft);
    await this._save();
    return { event: JSON.parse(JSON.stringify(draft)), now: this.now() };
  }

  _remapExdates(event, oldStart) {
    const oldAllDay = oldStart.length === 10;
    const oldTime = oldAllDay ? '' : oldStart.slice(10);
    const newTime = event.allDay ? '' : event.start.slice(10);
    const out = new Set();
    for (const ex of event.exdates || []) {
      if (!oldAllDay && ex.slice(10) !== oldTime) continue;
      const dateKey = ex.slice(0, 10);
      out.add(event.allDay ? dateKey : `${dateKey}${newTime}`);
    }
    return [...out].sort();
  }

  _applyMasterPatch(existing, patch, scope) {
    const merged = { ...existing };
    const allowed = ['title', 'description', 'location', 'color', 'calendarId', 'allDay', 'start', 'end', 'recurrence', 'reminders', 'exdates'];
    for (const key of allowed) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) merged[key] = patch[key];
    }
    // Moving an event without an explicit colour inherits the new calendar's colour.
    if (Object.prototype.hasOwnProperty.call(patch, 'calendarId') && !Object.prototype.hasOwnProperty.call(patch, 'color')) {
      delete merged.color;
    }
    const startChanged = merged.start !== existing.start || merged.allDay !== existing.allDay;
    if (startChanged && (patch.exdates === undefined)) merged.exdates = this._remapExdates(merged, existing.start);
    const normalized = normalizeEvent(merged, this.state.settings, this.state.calendars);
    normalized.id = existing.id;
    normalized.createdAt = existing.createdAt;
    normalized.updatedAt = new Date(this.now()).toISOString();
    for (const key of ['uid', 'parentId', 'originalStart']) {
      if (existing[key] !== undefined) normalized[key] = existing[key];
    }
    if (normalized.parentId) normalized.recurrence = null;
    return normalized;
  }

  async updateEvent(id, patch, options = {}) {
    if (!isPlainObject(patch)) throw new CalendarError('INVALID_INPUT', 'patch 必须是对象');
    const scope = options.scope === 'instance' ? 'instance' : 'all';
    const target = this._find(id);
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const originalStart = options.originalStart;

    if (scope === 'instance' && target.recurrence) {
      if (typeof originalStart !== 'string' || !originalStart) {
        throw new CalendarError('INVALID_INPUT', '仅修改此次日程时需要 originalStart');
      }
      if ((target.exdates || []).includes(originalStart)) {
        throw new CalendarError('NOT_FOUND', '该日程实例已被排除', { id, originalStart }, 404);
      }
      let occ = null;
      try {
        occ = E.occurrenceFromStart(target, originalStart);
      } catch {
        throw new CalendarError('INVALID_INPUT', `无效的 originalStart：${originalStart}`);
      }
      const stamp = E.stampForDate(target, originalStart.slice(0, 10));
      if (stamp !== originalStart || occ.startStamp !== originalStart) {
        throw new CalendarError('INVALID_INPUT', 'originalStart 与重复日程的时间不匹配');
      }
      this._ensureCapacity();
      const base = {
        ...target,
        id: undefined,
        uid: undefined,
        recurrence: null,
        exdates: [],
        start: occ.startStamp,
        end: occ.endStamp,
        createdAt: nowIso,
        updatedAt: nowIso,
        parentId: target.id,
        originalStart,
      };
      for (const key of ['title', 'description', 'location', 'color', 'calendarId', 'reminders', 'allDay']) {
        if (Object.prototype.hasOwnProperty.call(patch, key)) base[key] = patch[key];
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'calendarId') && !Object.prototype.hasOwnProperty.call(patch, 'color')) {
        delete base.color;
      }
      for (const key of ['start', 'end']) {
        if (Object.prototype.hasOwnProperty.call(patch, key)) base[key] = patch[key];
      }
      if (base.allDay !== target.allDay && patch.start === undefined && patch.end === undefined) {
        throw new CalendarError('INVALID_INPUT', '切换全天时需要同时提供新的开始和结束日期');
      }
      const override = normalizeEvent(base, this.state.settings, this.state.calendars);
      override.id = crypto.randomUUID();
      override.createdAt = nowIso;
      override.updatedAt = nowIso;
      override.parentId = target.id;
      override.originalStart = originalStart;
      override.recurrence = null;
      override.exdates = [];
      target.exdates = [...new Set([...(target.exdates || []), originalStart])].sort();
      target.updatedAt = nowIso;
      this.state.events.push(override);
      await this._save();
      return { event: JSON.parse(JSON.stringify(override)), masterId: target.id, now: nowMs };
    }

    const normalized = this._applyMasterPatch(target, patch, 'all');
    const index = this.state.events.findIndex((item) => item.id === id);
    this.state.events[index] = normalized;
    // Exceptions/overrides belong to the series; moving the series to another
    // calendar moves them too so the series never appears split across lists.
    if (normalized.calendarId !== target.calendarId) {
      for (const child of this.state.events) {
        if (child.parentId === id) {
          child.calendarId = normalized.calendarId;
          child.color = normalized.color;
          child.updatedAt = nowIso;
        }
      }
    }
    await this._save();
    return { event: JSON.parse(JSON.stringify(normalized)), now: nowMs };
  }

  _pruneReminderState() {
    const ids = new Set(this.state.events.map((event) => event.id));
    let changed = false;
    for (const rid of Object.keys(this.state.reminderState)) {
      const eventId = rid.split('|')[0];
      if (!ids.has(eventId)) {
        delete this.state.reminderState[rid];
        changed = true;
      }
    }
    return changed;
  }

  async deleteEvent(id, options = {}) {
    const scope = options.scope === 'instance' ? 'instance' : 'all';
    const target = this._find(id);
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    if (scope === 'instance' && target.recurrence) {
      const originalStart = options.originalStart;
      if (typeof originalStart !== 'string' || !originalStart) {
        throw new CalendarError('INVALID_INPUT', '仅删除此次日程时需要 originalStart');
      }
      let valid = false;
      try {
        const occ = E.occurrenceFromStart(target, originalStart);
        valid = occ.startStamp === originalStart && E.stampForDate(target, originalStart.slice(0, 10)) === originalStart;
      } catch { /* invalid */ }
      if (!valid) throw new CalendarError('INVALID_INPUT', 'originalStart 与重复日程的时间不匹配');
      if ((target.exdates || []).includes(originalStart)) throw new CalendarError('NOT_FOUND', '该日程实例已被排除', { id, originalStart }, 404);
      target.exdates = [...new Set([...(target.exdates || []), originalStart])].sort();
      target.updatedAt = nowIso;
      this._pruneReminderState();
      await this._save();
      return { deleted: 'instance', eventId: id, now: nowMs };
    }
    this.state.events = this.state.events.filter((event) => event.id !== id && event.parentId !== id);
    this._pruneReminderState();
    await this._save();
    return { deleted: scope === 'instance' ? 'event' : 'series', eventId: id, now: nowMs };
  }

  async saveSettings(patch) {
    const next = normalizeSettingsPatch(this.state.settings, patch);
    if (patch && patch.defaultCalendarId !== undefined
      && !this.state.calendars.some((item) => item.id === next.defaultCalendarId)) {
      throw new CalendarError('INVALID_INPUT', `默认日历不存在：${next.defaultCalendarId}`);
    }
    this.state.settings = next;
    await this._save();
    return { settings: this.getSettings(), now: this.now() };
  }

  async importCandidates(candidates, options = {}) {
    if (!Array.isArray(candidates)) throw new CalendarError('INVALID_INPUT', '导入数据无效');
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const imported = [];
    const skipped = [];
    const warnings = [];
    if (candidates.length > MAX_EVENTS) throw new CalendarError('LIMIT', `一次最多导入 ${MAX_EVENTS} 个事件`, {}, 409);
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      try {
        if (this.state.events.length >= MAX_EVENTS) throw new CalendarError('LIMIT', `最多保存 ${MAX_EVENTS} 个事件`);
        const uid = typeof candidate.uid === 'string' ? candidate.uid : undefined;
        if (uid && this.state.events.some((event) => event.uid === uid)) throw new CalendarError('DUPLICATE', '已存在相同 UID 的事件');
        const targetCalendarId = candidate.calendarId || options.calendarId || undefined;
        const draft = normalizeEvent(
          { ...candidate, ...(targetCalendarId ? { calendarId: targetCalendarId } : {}), id: undefined, createdAt: undefined, updatedAt: undefined, uid },
          this.state.settings,
          this.state.calendars,
        );
        draft.createdAt = nowIso;
        draft.updatedAt = nowIso;
        const duplicate = this.state.events.some((event) => event.title === draft.title && event.start === draft.start
          && event.end === draft.end && event.allDay === draft.allDay);
        if (duplicate) throw new CalendarError('DUPLICATE', '已存在同名同时间的日程');
        this.state.events.push(draft);
        imported.push(draft);
      } catch (error) {
        const title = isPlainObject(candidate) && typeof candidate.title === 'string' ? candidate.title : '未命名';
        const message = error instanceof CalendarError ? error.message : String(error.message || error);
        if (error instanceof CalendarError && error.code === 'LIMIT') throw error;
        skipped.push({ index, title, reason: message });
        warnings.push(`第 ${index + 1} 项「${title}」未导入：${message}`);
      }
    }
    if (imported.length > 0) await this._save();
    return { imported: imported.length, skipped: skipped.length, warnings, events: JSON.parse(JSON.stringify(imported)), skippedItems: skipped, now: nowMs };
  }

  /**
   * Compute due reminders without side effects, persist fired marks, and return
   * those marks so the client can show toasts.
   */
  async pollReminders(nowMs = this.now()) {
    const due = [];
    let changed = false;
    const addDue = (rid, event, startStamp, offsetMinutes, firedAt, triggerMs) => {
      let occ;
      try {
        occ = E.occurrenceFromStart(event, startStamp);
      } catch { return; }
      due.push({
        rid,
        eventId: event.id,
        occurrenceId: occ.occurrenceId,
        title: event.title,
        description: event.description || '',
        location: event.location || '',
        color: event.color || 'blue',
        allDay: event.allDay,
        startStamp: occ.startStamp,
        endStamp: occ.endStamp,
        startMs: occ.startMs,
        endMs: occ.endMs,
        offsetMinutes,
        triggerMs,
        firedAt,
        graceExpiresAt: nowMs + GRACE_MS,
      });
    };

    const events = this.state.events;
    const rangeEnd = nowMs + MAX_REMINDER_MINUTES * E.MS_MINUTE + 1;
    const rangeStart = nowMs - GRACE_MS - 1;
    for (const event of events) {
      if (!Array.isArray(event.reminders) || event.reminders.length === 0) continue;
      for (const startStamp of E.occurrenceStartStamps(event, rangeEnd)) {
        if (event.recurrence && Array.isArray(event.exdates) && event.exdates.includes(startStamp)) continue;
        let startMs;
        try { startMs = E.startMsOfStamp(event, startStamp); } catch { continue; }
        for (const offsetMinutes of event.reminders) {
          const triggerMs = startMs - offsetMinutes * E.MS_MINUTE;
          if (triggerMs > nowMs || triggerMs <= nowMs - GRACE_MS) continue;
          const rid = `${event.id}|${startStamp}|${offsetMinutes}`;
          const state = this.state.reminderState[rid] || {};
          if (state.dismissedAt) continue;
          if (state.firedAt) continue;
          if (state.snoozedUntil && state.snoozedUntil > nowMs) continue;
          this.state.reminderState[rid] = { ...state, firedAt: nowMs, snoozedUntil: null };
          addDue(rid, event, startStamp, offsetMinutes, nowMs, triggerMs);
          changed = true;
        }
      }
    }

    // Snoozed reminders may fire long after their original trigger time.
    for (const [rid, state] of Object.entries(this.state.reminderState)) {
      if (!state || state.firedAt || state.dismissedAt) continue;
      if (!state.snoozedUntil || state.snoozedUntil > nowMs) continue;
      const parts = rid.split('|');
      if (parts.length !== 3) { delete this.state.reminderState[rid]; changed = true; continue; }
      const [eventId, startStamp, offsetRaw] = parts;
      const event = events.find((item) => item.id === eventId);
      if (!event) { delete this.state.reminderState[rid]; changed = true; continue; }
      const offsetMinutes = Number(offsetRaw);
      this.state.reminderState[rid] = { ...state, firedAt: nowMs, snoozedUntil: null };
      let startMs = 0;
      try { startMs = E.startMsOfStamp(event, startStamp); } catch { /* keep 0 */ }
      addDue(rid, event, startStamp, offsetMinutes, nowMs, startMs - offsetMinutes * E.MS_MINUTE);
      changed = true;
    }

    if (changed) {
      // Keep state bounded: prune dismissed records older than 60 days.
      const cutoff = nowMs - 60 * E.MS_DAY;
      for (const [rid, state] of Object.entries(this.state.reminderState)) {
        if (state && (state.dismissedAt || state.firedAt) && (state.dismissedAt || state.firedAt) < cutoff) delete this.state.reminderState[rid];
      }
      await this._save();
    }
    return { reminders: due, now: nowMs };
  }

  _reminderKey(rid) {
    if (typeof rid !== 'string' || rid.split('|').length !== 3) {
      throw new CalendarError('INVALID_INPUT', '无效的提醒标识');
    }
    return rid;
  }

  async snoozeReminder(rid, minutes) {
    this._reminderKey(rid);
    const n = Number(minutes);
    if (![5, 10, 15, 30, 60, 240, 1440].includes(n)) {
      throw new CalendarError('INVALID_INPUT', '稍后提醒的分钟数必须是 5 / 10 / 15 / 30 / 60 / 240 / 1440');
    }
    const nowMs = this.now();
    const state = this.state.reminderState[rid];
    if (!state) throw new CalendarError('NOT_FOUND', '该提醒已不存在或尚未触发', { rid }, 404);
    if (state.dismissedAt) throw new CalendarError('NOT_FOUND', '该提醒已关闭', { rid }, 404);
    this.state.reminderState[rid] = { ...state, firedAt: null, snoozedUntil: nowMs + n * E.MS_MINUTE };
    await this._save();
    return { rid, snoozedUntil: nowMs + n * E.MS_MINUTE, now: nowMs };
  }

  async dismissReminder(rid) {
    this._reminderKey(rid);
    const nowMs = this.now();
    const state = this.state.reminderState[rid] || {};
    this.state.reminderState[rid] = { ...state, dismissedAt: nowMs, firedAt: state.firedAt || nowMs, snoozedUntil: null };
    await this._save();
    return { rid, dismissedAt: nowMs, now: nowMs };
  }
}

module.exports = {
  CalendarStore,
  CalendarError,
  COLORS,
  DEFAULT_CALENDAR,
  STORE_VERSION,
  GRACE_MS,
  DEFAULT_SETTINGS,
  MAX_REMINDER_MINUTES,
  normalizeEvent,
  normalizeRecurrence,
  normalizeSettingsPatch,
};
