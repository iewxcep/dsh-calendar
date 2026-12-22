'use strict';

const E = require('./engine.cjs');
const { CalendarError, COLORS } = require('./store.cjs');

const COLOR_DESCRIPTIONS = {
  blue: '蓝色（默认，类似 Google 日历的 Peacock）',
  tomato: '番茄红',
  mint: '薄荷绿',
  amber: '琥珀黄',
  violet: '紫罗兰',
  rose: '玫瑰粉',
  slate: '石板灰',
};

function localZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'local'; } catch { return 'local'; }
}

function parseRangePoint(input, field) {
  if (typeof input !== 'string' || !input.trim()) throw new CalendarError('INVALID_INPUT', `${field} 需要本地日期 YYYY-MM-DD 或时间 YYYY-MM-DDTHH:mm[:ss]`);
  const value = input.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const key = E.normalizeDateKey(value);
    if (!key) throw new CalendarError('INVALID_INPUT', `${field} 不是有效日期：${value}`);
    return E.localDateToMs(key);
  }
  const stamp = E.normalizeTimeStamp(value);
  if (stamp) return E.localWallToMs(stamp);
  // Also tolerate an ISO instant with an explicit offset; it is unambiguous.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  throw new CalendarError('INVALID_INPUT', `${field} 需要本地日期 YYYY-MM-DD 或时间 YYYY-MM-DDTHH:mm[:ss]（本机时区 ${localZone()}）`);
}

const recurrenceSchema = {
  type: ['object', 'null'],
  description: '重复规则；null 表示不重复',
  properties: {
    freq: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'yearly'] },
    interval: { type: 'integer', minimum: 1, maximum: 99, description: '间隔，默认 1' },
    daysOfWeek: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, description: '仅 weekly 使用：0=周日 … 6=周六；缺省为开始日的星期' },
    endType: { type: 'string', enum: ['never', 'until', 'count'] },
    until: { type: 'string', description: 'endType=until 时的最后一天 YYYY-MM-DD（含当天）' },
    count: { type: 'integer', minimum: 1, maximum: 1000, description: 'endType=count 时的总次数' },
  },
  required: ['freq'],
  additionalProperties: false,
};

const eventInputProperties = {
  title: { type: 'string', description: '标题（必填）' },
  allDay: { type: 'boolean', description: '是否为全天事件' },
  start: { type: 'string', description: '开始：定时用本地墙钟 YYYY-MM-DDTHH:mm[:ss]；全天用 YYYY-MM-DD' },
  end: { type: 'string', description: '结束（不包含）：定时用本地墙钟；全天用 YYYY-MM-DD，必须晚于开始日期' },
  description: { type: 'string' },
  location: { type: 'string' },
  calendarId: { type: 'string', description: '所属日历 id；先用 calendar_list_calendars 查看。创建时不传使用默认日历；修改时不传保持原日历。' },
  color: { type: 'string', enum: COLORS, description: Object.entries(COLOR_DESCRIPTIONS).map(([k, v]) => `${k}=${v}`).join('；') },
  recurrence: recurrenceSchema,
  reminders: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 20160 }, description: '开始前多少分钟提醒，可多个；0 表示开始时；[] 表示不提醒' },
};

function toolText(value) {
  return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }];
}

function exportOccurrence(occ) {
  return {
    occurrenceId: occ.occurrenceId,
    eventId: occ.eventId,
    calendarId: occ.calendarId,
    title: occ.title,
    start: occ.startStamp,
    end: occ.endStamp,
    allDay: occ.allDay,
    location: occ.location || '',
    description: occ.description || '',
    color: occ.color || 'blue',
    recurrence: occ.recurrence || null,
    reminders: occ.reminders || [],
    originalStart: occ.originalStart || undefined,
    parentId: occ.parentId || undefined,
  };
}

function registerTools(ctx, store) {
  const tools = ctx.tools;
  if (!tools || typeof tools.register !== 'function') return () => {};
  const disposers = [];
  const add = (definition) => {
    const dispose = tools.register(definition);
    if (typeof dispose === 'function') disposers.push(dispose);
  };

  add({
    name: 'calendar_list_events',
    description: '查询 DSH 日历中的日程（展开重复日程）。时间均为本机时区的本地墙钟时间。默认范围是今天起 30 天。结果按开始时间升序，最多返回 limit 条。start 含、end 不含。',
    parameters: {
      type: 'object',
      properties: {
        start: { type: 'string', description: '查询开始，YYYY-MM-DD 或 YYYY-MM-DDTHH:mm[:ss]（本机时区）；缺省为今天 00:00' },
        end: { type: 'string', description: '查询结束（不含），格式同 start；缺省为开始日期后 30 天' },
        calendarId: { type: 'string', description: '只看某个日历（先用 calendar_list_calendars 查看）；不传则包含所有日历' },
        query: { type: 'string', description: '可选关键词，匹配标题、地点、描述（不区分大小写）' },
        limit: { type: 'integer', minimum: 1, maximum: 500, description: '最多返回条数，默认 200' },
      },
      additionalProperties: false,
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => toolText(value) },
    async execute(args = {}) {
      const nowMs = store.now();
      const startMs = args.start !== undefined ? parseRangePoint(args.start, 'start') : E.localDateToMs(E.todayKey(nowMs));
      let endMs;
      if (args.end !== undefined) endMs = parseRangePoint(args.end, 'end');
      else endMs = E.localDateToMs(E.addDaysKey(E.msToDateKey(startMs), 30));
      if (endMs <= startMs) throw new CalendarError('INVALID_INPUT', 'end 必须晚于 start');
      if (endMs - startMs > 3660 * E.MS_DAY) throw new CalendarError('INVALID_INPUT', '查询范围不能超过 10 年');
      const limit = args.limit === undefined ? 200 : Number(args.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new CalendarError('INVALID_INPUT', 'limit 必须是 1–500 的整数');
      const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
      const calendars = store.getCalendars();
      if (args.calendarId !== undefined && !calendars.some((item) => item.id === args.calendarId)) {
        throw new CalendarError('NOT_FOUND', `找不到日历：${args.calendarId}`, {}, 404);
      }
      let occurrences = E.listOccurrences(store.getEvents(), startMs, endMs);
      if (args.calendarId !== undefined) occurrences = occurrences.filter((occ) => occ.calendarId === args.calendarId);
      if (query) {
        occurrences = occurrences.filter((occ) => `${occ.title}\n${occ.location || ''}\n${occ.description || ''}`.toLowerCase().includes(query));
      }
      const total = occurrences.length;
      const limited = occurrences.slice(0, limit);
      return {
        timeZone: localZone(),
        range: { start: E.msToLocalStamp(startMs), end: E.msToLocalStamp(endMs) },
        now: E.msToLocalStamp(nowMs),
        total,
        returned: limited.length,
        truncated: total > limited.length,
        events: limited.map((occ) => ({
          ...exportOccurrence(occ),
          calendarName: (calendars.find((item) => item.id === occ.calendarId) || {}).name || '',
        })),
      };
    },
  });

  add({
    name: 'calendar_find_free_time',
    description: '在 DSH 日历中查找一段空闲时间（自动展开重复日程）。时间均为本机时区的本地墙钟时间。默认在 start 起 7 天内的每个工作日 09:00–18:00 里，查找不短于 30 分钟的空档；可用 minMinutes、dayStart、dayEnd、includeWeekends 调整。返回升序的 slots（start/end 为本地墙钟时间）。start 含、end 不含。',
    parameters: {
      type: 'object',
      properties: {
        start: { type: 'string', description: '查询开始，YYYY-MM-DD 或 YYYY-MM-DDTHH:mm[:ss]（本机时区）；缺省为今天 00:00' },
        end: { type: 'string', description: '查询结束（不含），格式同 start；缺省为 start 所在日期起 7 天' },
        minMinutes: { type: 'integer', minimum: 1, maximum: 1440, description: '最短空档时长（分钟），默认 30' },
        dayStart: { type: 'string', description: '每天考虑的时间段开始，HH:mm，默认 09:00' },
        dayEnd: { type: 'string', description: '每天考虑的时间段结束，HH:mm，默认 18:00' },
        includeWeekends: { type: 'boolean', description: '是否也考虑周六、周日；默认 false（只看周一至周五）' },
        maxResults: { type: 'integer', minimum: 1, maximum: 50, description: '最多返回的空档数量，默认 10' },
      },
      additionalProperties: false,
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => toolText(value) },
    async execute(args = {}) {
      const nowMs = store.now();
      const startMs = args.start !== undefined ? parseRangePoint(args.start, 'start') : E.localDateToMs(E.todayKey(nowMs));
      let endMs;
      if (args.end !== undefined) endMs = parseRangePoint(args.end, 'end');
      else endMs = E.localDateToMs(E.addDaysKey(E.msToDateKey(startMs), 7));
      if (endMs <= startMs) throw new CalendarError('INVALID_INPUT', 'end 必须晚于 start');
      if (endMs - startMs > 366 * E.MS_DAY) throw new CalendarError('INVALID_INPUT', '空闲时间查询范围不能超过 366 天');
      const minMinutes = args.minMinutes === undefined ? 30 : Number(args.minMinutes);
      if (!Number.isInteger(minMinutes) || minMinutes < 1 || minMinutes > 1440) throw new CalendarError('INVALID_INPUT', 'minMinutes 必须是 1–1440 的整数');
      const maxResults = args.maxResults === undefined ? 10 : Number(args.maxResults);
      if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 50) throw new CalendarError('INVALID_INPUT', 'maxResults 必须是 1–50 的整数');
      const dayStart = args.dayStart === undefined ? '09:00' : args.dayStart;
      const dayEnd = args.dayEnd === undefined ? '18:00' : args.dayEnd;
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(dayStart) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(dayEnd)) {
        throw new CalendarError('INVALID_INPUT', 'dayStart/dayEnd 需要 HH:mm 格式，例如 09:00');
      }
      if (dayStart >= dayEnd) throw new CalendarError('INVALID_INPUT', 'dayEnd 必须晚于 dayStart');
      const includeWeekends = args.includeWeekends === true;
      // Hidden calendars are ignored when looking for free time.
      const visibleIds = new Set(store.getCalendars().filter((item) => item.visible).map((item) => item.id));
      const occurrences = E.listOccurrences(store.getEvents(), startMs, endMs)
        .filter((occ) => visibleIds.has(occ.calendarId));
      const minMs = minMinutes * 60000;
      const slots = [];
      let total = 0;
      let dayKey = E.msToDateKey(startMs);
      const lastKey = E.msToDateKey(endMs);
      for (let guard = 0; guard < 400 && dayKey <= lastKey; guard += 1) {
        const dayOfWeek = new Date(E.localDateToMs(dayKey)).getDay();
        const dayStartMs = E.localWallToMs(`${dayKey}T${dayStart}:00`);
        const dayEndMs = E.localWallToMs(`${dayKey}T${dayEnd}:00`);
        const windowStart = Math.max(startMs, dayStartMs);
        const windowEnd = Math.min(endMs, dayEndMs);
        if ((includeWeekends || (dayOfWeek !== 0 && dayOfWeek !== 6)) && windowEnd - windowStart >= minMs) {
          const busy = [];
          for (const occ of occurrences) {
            if (occ.allDay) {
              const firstDay = occ.startStamp.slice(0, 10);
              const lastDay = occ.endStamp.slice(0, 10);
              if (dayKey >= firstDay && dayKey < lastDay) busy.push([windowStart, windowEnd]);
            } else if (occ.startMs < windowEnd && occ.endMs > windowStart) {
              busy.push([Math.max(windowStart, occ.startMs), Math.min(windowEnd, occ.endMs)]);
            }
          }
          busy.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
          let cursor = windowStart;
          for (const [busyStart, busyEnd] of busy) {
            if (busyStart > cursor) {
              const gap = Math.min(busyStart, windowEnd) - cursor;
              if (gap >= minMs) {
                total += 1;
                if (slots.length < maxResults) slots.push({ start: E.msToLocalStamp(cursor), end: E.msToLocalStamp(Math.min(busyStart, windowEnd)), durationMinutes: Math.round(gap / 60000) });
              }
            }
            cursor = Math.max(cursor, busyEnd);
            if (cursor >= windowEnd) break;
          }
          if (windowEnd > cursor) {
            const gap = windowEnd - cursor;
            if (gap >= minMs) {
              total += 1;
              if (slots.length < maxResults) slots.push({ start: E.msToLocalStamp(cursor), end: E.msToLocalStamp(windowEnd), durationMinutes: Math.round(gap / 60000) });
            }
          }
        }
        dayKey = E.addDaysKey(dayKey, 1);
      }
      return {
        ok: true,
        timeZone: localZone(),
        range: { start: E.msToLocalStamp(startMs), end: E.msToLocalStamp(endMs) },
        dayWindow: { start: dayStart, end: dayEnd, includeWeekends },
        minMinutes,
        total,
        returned: slots.length,
        truncated: total > slots.length,
        slots,
        note: slots.length === 0 ? '该范围内没有符合条件的空档；可考虑扩大时间范围、缩短空档时长，或放宽每天的时间窗口。' : 'slots 为该范围内符合条件的前若干个空档。',
      };
    },
  });

  add({
    name: 'calendar_create_event',
    description: '在 DSH 日历中创建日程。创建前请先在对话中向用户确认标题与时间；若怀疑与已有日程冲突，先用 calendar_find_free_time 或 calendar_list_events 检查。时间为本机时区的本地墙钟时间（无 UTC/Z 后缀）。定时事件示例：start="2026-03-05T14:00", end="2026-03-05T15:00"；全天事件需 allDay=true，end 为不包含的结束日期（单日事件 end=次日）。reminders 为开始前分钟数数组；不传时全天事件默认不提醒，定时事件默认提前 10 分钟。重复日程使用 recurrence。返回新建事件的 id。',
    parameters: {
      type: 'object',
      properties: eventInputProperties,
      required: ['title', 'start', 'end'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => toolText(value) },
    async execute(args = {}) {
      const { event } = await store.createEvent(args);
      return {
        ok: true,
        event: {
          id: event.id, occurrenceId: event.recurrence ? undefined : `${event.id}|${event.start}`,
          calendarId: event.calendarId,
          title: event.title, start: event.start, end: event.end, allDay: event.allDay,
          description: event.description, location: event.location, color: event.color,
          recurrence: event.recurrence, reminders: event.reminders,
        },
        note: event.recurrence ? '重复日程已创建；单次实例用 calendar_list_events 查询。' : '日程已创建。',
      };
    },
  });

  add({
    name: 'calendar_update_event',
    description: '修改 DSH 日历中的日程。修改前请先向用户确认要改的内容，并用 calendar_list_events 取得要改的实例。修改或删除重复日程时先 calendar_list_events 取得 occurrenceId（形如 "eventId|开始时间"）。修改：传 id=eventId；默认 scope="all" 修改整个日程（含所有重复实例）。若只改某一次，scope="instance" 且 occurrenceStart=该实例的开始时间（occurrence.start），并只把要变动的字段放进 patch（start/end 使用完整本地时间/日期）。删除：id=eventId，默认 scope="all" 删除整个日程及重复例外；只删某次则 scope="instance" 且 occurrenceStart=该实例开始时间。patch 中可修改 title/start/end/allDay/description/location/color/recurrence/reminders。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '事件 id（重复日程的 eventId）' },
        patch: { type: 'object', description: '要修改的字段；未提供的字段保持不变', properties: eventInputProperties, additionalProperties: false },
        scope: { type: 'string', enum: ['all', 'instance'], description: 'all=整个日程（默认）；instance=仅 occurrenceStart 指定的那一次' },
        occurrenceStart: { type: 'string', description: 'scope=instance 时必填：要修改的那次实例的开始时间（取自 occurrence.start）' },
      },
      required: ['id', 'patch'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => toolText(value) },
    async execute(args = {}) {
      if (!args.patch || typeof args.patch !== 'object' || Array.isArray(args.patch)) throw new CalendarError('INVALID_INPUT', 'patch 必须是对象');
      const result = await store.updateEvent(args.id, args.patch, { scope: args.scope || 'all', originalStart: args.occurrenceStart });
      const event = result.event;
      return {
        ok: true,
        event: { id: event.id, calendarId: event.calendarId, title: event.title, start: event.start, end: event.end, allDay: event.allDay, description: event.description, location: event.location, color: event.color, recurrence: event.recurrence, reminders: event.reminders, originalStart: event.originalStart, parentId: event.parentId },
        scope: args.scope === 'instance' ? 'instance' : 'all',
      };
    },
  });

  add({
    name: 'calendar_delete_event',
    description: '删除 DSH 日历中的日程。默认 scope="all" 删除整个日程（重复日程会同时删除所有例外）。只删除重复日程的某一次：先 calendar_list_events 取得 occurrenceId，传 id=eventId、scope="instance"、occurrenceStart=该实例的 start。删除后无法恢复，请先向用户确认。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '事件 id' },
        scope: { type: 'string', enum: ['all', 'instance'], description: 'all=整个日程（默认）；instance=仅某一次重复实例' },
        occurrenceStart: { type: 'string', description: 'scope=instance 时必填：该实例的开始时间' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => toolText(value) },
    async execute(args = {}) {
      const result = await store.deleteEvent(args.id, { scope: args.scope || 'all', originalStart: args.occurrenceStart });
      return { ok: true, deleted: result.deleted, eventId: args.id };
    },
  });

  add({
    name: 'calendar_list_calendars',
    description: '列出 DSH 日历中的日历列表：每个日历的 id、名称、颜色、是否显示、是否为默认日历，以及所拥有的日程条数。修改事件前可用它确认 calendarId。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => toolText(value) },
    async execute() {
      const events = store.getEvents();
      const settings = store.getSettings();
      return {
        ok: true,
        defaultCalendarId: settings.defaultCalendarId,
        calendars: store.getCalendars().map((calendar) => ({
          ...calendar,
          isDefault: calendar.id === settings.defaultCalendarId,
          eventCount: events.filter((event) => event.calendarId === calendar.id).length,
        })),
      };
    },
  });

  add({
    name: 'calendar_create_calendar',
    description: '在 DSH 日历中创建新日历（开始前先在对话中向用户确认名称与颜色）。name 必填；color 可用 blue/tomato/mint/amber/violet/rose/slate，缺省时自动从调色板选择。新日历中的日程默认继承日历颜色。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '日历名称（1–100 个字符，不能与已有日历重名）' },
        color: { type: 'string', enum: COLORS, description: '日历颜色；不传自动选择' },
      },
      required: ['name'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => toolText(value) },
    async execute(args = {}) {
      const result = await store.createCalendar(args);
      return { ok: true, calendar: result.calendar, calendars: result.calendars, note: '新日历已创建。' };
    },
  });

  add({
    name: 'calendar_update_calendar',
    description: '重命名、改颜色或显示/隐藏一个 DSH 日历。修改前先向用户确认；用 calendar_list_calendars 查看 id。patch 可包含 name / color / visible（布尔值，false 表示隐藏：界面不展示，查找空闲时间时忽略）。修改 color 会同步更新该日历中的全部日程颜色。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '日历 id' },
        patch: {
          type: 'object',
          properties: {
            name: { type: 'string', description: '新名称（不能与已有日历重名）' },
            color: { type: 'string', enum: COLORS, description: '新颜色，会同步更新该日历的所有日程' },
            visible: { type: 'boolean', description: '是否在界面显示' },
          },
          additionalProperties: false,
        },
      },
      required: ['id', 'patch'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => toolText(value) },
    async execute(args = {}) {
      if (!args.patch || typeof args.patch !== 'object' || Array.isArray(args.patch)) throw new CalendarError('INVALID_INPUT', 'patch 必须是对象');
      const result = await store.updateCalendar(args.id, args.patch);
      return { ok: true, calendar: result.calendar, calendars: result.calendars, updatedEvents: result.updatedEvents };
    },
  });

  add({
    name: 'calendar_set_default_calendar',
    description: '把指定日历设为 DSH 日历的默认日历。默认日历是未指定 calendarId 时创建日程的去处，且不能被删除。设置前先向用户确认。',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: '要设为默认的日历 id' } },
      required: ['id'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => toolText(value) },
    async execute(args = {}) {
      const result = await store.setDefaultCalendar(args.id);
      return { ok: true, defaultCalendarId: result.settings.defaultCalendarId, calendars: result.calendars };
    },
  });

  add({
    name: 'calendar_delete_calendar',
    description: '删除一个非默认的 DSH 日历，并永久删除其中的全部日程（无法恢复）。默认日历受保护，不能删除；至少会保留一个日历。删除前请先向用户说明将一并删除多少日程并取得确认，可用 calendar_list_calendars 查看。',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: '要删除的日历 id（不能是默认日历）' } },
      required: ['id'],
      additionalProperties: false,
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => toolText(value) },
    async execute(args = {}) {
      const result = await store.deleteCalendar(args.id);
      return { ok: true, deleted: 'calendar', calendarId: args.id, deletedEvents: result.deletedEvents };
    },
  });

  return () => {
    for (const dispose of disposers.splice(0)) {
      try { dispose(); } catch { /* ignore cleanup errors */ }
    }
  };
}

module.exports = { registerTools, parseRangePoint, localZone };
