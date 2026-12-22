'use strict';

const E = require('./engine.cjs');
const { CalendarError, COLORS } = require('./store.cjs');
const { exportIcs, parseIcs } = require('./ics.cjs');

const CHANNEL = '/dsh-calendar';
const PLUGIN_VERSION = '0.1.0';

function errorResult(error) {
  if (error instanceof CalendarError) {
    return { ok: false, error: { code: error.code, message: error.message, details: error.details || {} } };
  }
  console.error('[dsh-calendar] unexpected error:', error);
  return { ok: false, error: { code: 'INTERNAL', message: error && error.message ? error.message : '日历内部错误', details: {} } };
}

async function dispatch(store, endpoint, payload) {
  const args = payload === undefined || payload === null ? {} : payload;
  if (typeof args !== 'object' || Array.isArray(args)) {
    throw new CalendarError('INVALID_INPUT', '请求参数必须是对象');
  }
  switch (endpoint) {
    case 'ping':
      return { ok: true, version: PLUGIN_VERSION, now: store.now(), timeZone: localTimeZone() };
    case 'snapshot':
      return { ok: true, snapshot: store.getSnapshot(), warning: store.lastLoadWarning || undefined };
    case 'occurrences.list': {
      const { startMs, endMs } = args;
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
        throw new CalendarError('INVALID_INPUT', '时间范围无效：需要 endMs 大于 startMs');
      }
      if (endMs - startMs > 800 * E.MS_DAY) {
        throw new CalendarError('INVALID_INPUT', '一次最多查询 800 天的日程实例');
      }
      return {
        ok: true,
        occurrences: E.listOccurrences(store.getEvents(), startMs, endMs),
        now: store.now(),
        timeZone: localTimeZone(),
      };
    }
    case 'event.create': {
      const result = await store.createEvent(args);
      return { ok: true, event: result.event, now: result.now };
    }
    case 'event.update': {
      if (typeof args.id !== 'string' || !args.id) throw new CalendarError('INVALID_INPUT', '缺少事件 id');
      if (!args.patch || typeof args.patch !== 'object' || Array.isArray(args.patch)) throw new CalendarError('INVALID_INPUT', '缺少 patch');
      const result = await store.updateEvent(args.id, args.patch, { scope: args.scope, originalStart: args.originalStart });
      return { ok: true, ...result };
    }
    case 'event.delete': {
      if (typeof args.id !== 'string' || !args.id) throw new CalendarError('INVALID_INPUT', '缺少事件 id');
      const result = await store.deleteEvent(args.id, { scope: args.scope, originalStart: args.originalStart });
      return { ok: true, ...result };
    }
    case 'settings.save': {
      const result = await store.saveSettings(args);
      return { ok: true, ...result };
    }
    case 'calendar.create': {
      const result = await store.createCalendar(args);
      return { ok: true, ...result };
    }
    case 'calendar.update': {
      if (typeof args.id !== 'string' || !args.id) throw new CalendarError('INVALID_INPUT', '缺少日历 id');
      const patch = args.patch && typeof args.patch === 'object' && !Array.isArray(args.patch)
        ? args.patch
        : { name: args.name, color: args.color, visible: args.visible };
      const result = await store.updateCalendar(args.id, patch);
      return { ok: true, ...result };
    }
    case 'calendar.delete': {
      if (typeof args.id !== 'string' || !args.id) throw new CalendarError('INVALID_INPUT', '缺少日历 id');
      const result = await store.deleteCalendar(args.id);
      return { ok: true, ...result };
    }
    case 'calendar.setDefault': {
      if (typeof args.id !== 'string' || !args.id) throw new CalendarError('INVALID_INPUT', '缺少日历 id');
      const result = await store.setDefaultCalendar(args.id);
      return { ok: true, ...result };
    }
    case 'reminders.poll': {
      const result = await store.pollReminders(store.now());
      return { ok: true, ...result };
    }
    case 'reminders.snooze': {
      if (typeof args.rid !== 'string') throw new CalendarError('INVALID_INPUT', '缺少提醒 rid');
      const result = await store.snoozeReminder(args.rid, args.minutes);
      return { ok: true, ...result };
    }
    case 'reminders.dismiss': {
      if (typeof args.rid !== 'string') throw new CalendarError('INVALID_INPUT', '缺少提醒 rid');
      const result = await store.dismissReminder(args.rid);
      return { ok: true, ...result };
    }
    case 'ics.import': {
      if (typeof args.text !== 'string' || !args.text.trim()) throw new CalendarError('INVALID_INPUT', '请提供 .ics 文件内容');
      if (args.text.length > 3_000_000) throw new CalendarError('INVALID_INPUT', 'ICS 文件不能超过 3 MB');
      let parsed;
      try {
        parsed = parseIcs(args.text, { now: store.now() });
      } catch (error) {
        throw new CalendarError('INVALID_INPUT', `无法读取 .ics 文件：${error.message}`);
      }
      const imported = await store.importCandidates(parsed.candidates, { calendarId: args.calendarId });
      return {
        ok: true,
        imported: imported.imported,
        skipped: imported.skipped + parsed.skipped,
        warnings: [...parsed.warnings, ...imported.warnings],
        skippedItems: imported.skippedItems,
        now: imported.now,
      };
    }
    case 'ics.export': {
      const events = store.getEvents();
      const nowMs = store.now();
      return {
        ok: true,
        filename: `dsh-calendar-${E.todayKey(nowMs)}.ics`,
        content: exportIcs(events, { now: nowMs }),
        count: events.length,
      };
    }
    default:
      throw new CalendarError('NOT_FOUND', `未知的日历接口：${endpoint}`, { endpoint }, 404);
  }
}

function localTimeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'local'; } catch { return 'local'; }
}

/** Exposed for tests and for the Host registration wrapper. */
async function handleRequest(store, endpoint, payload) {
  try {
    if (typeof endpoint !== 'string') throw new CalendarError('INVALID_INPUT', 'endpoint 必须是字符串');
    const value = await dispatch(store, endpoint, payload);
    return { ok: true, value };
  } catch (error) {
    return errorResult(error);
  }
}

function registerRpc(ctx, store) {
  const connection = ctx.connection;
  if (!connection || !connection.rpc || typeof connection.rpc.handle !== 'function') {
    throw new Error('[dsh-calendar] connection.rpc.handle 不可用，无法挂载 RPC 接口');
  }
  return connection.rpc.handle(CHANNEL, async (endpoint, payload, _signal, _peer) => handleRequest(store, endpoint, payload));
}

module.exports = { CHANNEL, PLUGIN_VERSION, COLORS, handleRequest, registerRpc, errorResult };
