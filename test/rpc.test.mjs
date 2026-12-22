import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { CalendarStore } = require('../lib/store.cjs');
const { handleRequest, CHANNEL } = require('../lib/rpc.cjs');

const base = new Date(2026, 11, 21, 10, 0, 0).getTime();

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-calendar-rpc-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  const store = new CalendarStore({ dataDir: dir, now: () => base });
  await store.init();
  return { dir, store };
}

test('RPC envelope: ping, CRUD, settings, reminders and errors', async (t) => {
  const { store } = await setup(t);
  const ping = await handleRequest(store, 'ping', {});
  assert.equal(ping.ok, true);
  assert.equal(ping.value.ok, true);
  assert.equal(ping.value.now, base);
  assert.equal(typeof ping.value.timeZone, 'string');

  const created = await handleRequest(store, 'event.create', {
    title: '设计评审', start: '2026-12-21T10:09', end: '2026-12-21T11:00',
    recurrence: { freq: 'weekly', interval: 1, daysOfWeek: [1], endType: 'count', count: 2 },
  });
  assert.equal(created.ok, true);
  assert.equal(created.value.event.id.length, 36);
  assert.equal(created.value.event.reminders[0], 10);
  const id = created.value.event.id;

  const snap = await handleRequest(store, 'snapshot', {});
  assert.equal(snap.ok, true);
  assert.equal(snap.value.snapshot.events.length, 1);
  assert.equal(snap.value.snapshot.settings.weekStart, 1);
  assert.equal(snap.value.snapshot.now, base);
  assert.equal(snap.value.warning, undefined);

  const updated = await handleRequest(store, 'event.update', {
    id, scope: 'instance', originalStart: '2026-12-28T10:09:00', patch: { title: '评审（加时）', end: '2026-12-28T11:30' },
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.value.event.parentId, id);
  assert.equal(updated.value.event.title, '评审（加时）');
  assert.equal(updated.value.event.start, '2026-12-28T10:09:00');
  const snap2 = await handleRequest(store, 'snapshot', {});
  assert.equal(snap2.value.snapshot.events.length, 2);

  const rejected = await handleRequest(store, 'event.create', { title: '', start: '2026-12-21T10:00', end: '2026-12-21T11:00' });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.code, 'INVALID_INPUT');
  const noId = await handleRequest(store, 'event.delete', {});
  assert.equal(noId.ok, false);
  assert.equal(noId.error.code, 'INVALID_INPUT');
  const notFound = await handleRequest(store, 'event.update', { id: 'nope', patch: { title: 'X' } });
  assert.equal(notFound.ok, false);
  assert.equal(notFound.error.code, 'NOT_FOUND');
  const unknown = await handleRequest(store, 'no.such.endpoint', {});
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'NOT_FOUND');
  const arrayPayload = await handleRequest(store, 'snapshot', []);
  assert.equal(arrayPayload.ok, false);
  assert.equal(arrayPayload.error.code, 'INVALID_INPUT');

  const settings = await handleRequest(store, 'settings.save', { defaultReminders: [0, 15], defaultDuration: 45, timeFormat: '12h' });
  assert.equal(settings.ok, true);
  assert.deepEqual(settings.value.settings.defaultReminders, [0, 15]);
  assert.equal(settings.value.settings.defaultDuration, 45);
  const badSettings = await handleRequest(store, 'settings.save', { defaultDuration: 1 });
  assert.equal(badSettings.ok, false);

  const poll = await handleRequest(store, 'reminders.poll', {});
  assert.equal(poll.ok, true);
  assert.equal(poll.value.reminders.length, 1);
  const rid = poll.value.reminders[0].rid;
  assert.equal(rid, `${id}|2026-12-21T10:09:00|10`);
  assert.equal((await handleRequest(store, 'reminders.poll', {})).value.reminders.length, 0);
  const snoozed = await handleRequest(store, 'reminders.snooze', { rid, minutes: 5 });
  assert.equal(snoozed.ok, true);
  assert.equal(snoozed.value.snoozedUntil, base + 5 * 60_000);
  const dismissed = await handleRequest(store, 'reminders.dismiss', { rid });
  assert.equal(dismissed.ok, true);
  assert.equal((await handleRequest(store, 'reminders.poll', {})).value.reminders.length, 0);
  const badSnooze = await handleRequest(store, 'reminders.snooze', { rid, minutes: 5 });
  assert.equal(badSnooze.ok, false);
  assert.equal(badSnooze.error.code, 'NOT_FOUND');

  const del = await handleRequest(store, 'event.delete', { id });
  assert.equal(del.ok, true);
  assert.equal(del.value.deleted, 'series');
  const snap3 = await handleRequest(store, 'snapshot', {});
  assert.equal(snap3.value.snapshot.events.length, 0);
});

test('RPC ICS export and import round-trip with deduplication errors', async (t) => {
  const { store } = await setup(t);
  const created = await handleRequest(store, 'event.create', {
    title: '带逗号的会议, 第一期', start: '2026-12-22T14:00', end: '2026-12-22T15:00', reminders: [0, 30], location: '线上',
  });
  assert.equal(created.ok, true);
  const exported = await handleRequest(store, 'ics.export', {});
  assert.equal(exported.ok, true);
  assert.match(exported.value.filename, /^dsh-calendar-\d{4}-\d{2}-\d{2}\.ics$/);
  assert.match(exported.value.content, /^BEGIN:VCALENDAR\r\n/);
  assert.equal(exported.value.count, 1);

  const reimport = await handleRequest(store, 'ics.import', { text: exported.value.content });
  assert.equal(reimport.ok, true);
  assert.equal(reimport.value.imported, 0);
  assert.equal(reimport.value.skipped, 1);
  assert.equal(reimport.value.warnings.length, 1);

  const fresh = await handleRequest(store, 'ics.import', {
    text: 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:fresh-1\r\nDTSTART;VALUE=DATE:20261225\r\nDTEND;VALUE=DATE:20261226\r\nSUMMARY:圣诞假期\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n',
  });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.value.imported, 1);
  assert.equal(fresh.value.skipped, 0);
  assert.deepEqual(fresh.value.warnings, []);

  const bad = await handleRequest(store, 'ics.import', { text: 'garbage' });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'INVALID_INPUT');
  const empty = await handleRequest(store, 'ics.import', { text: '  ' });
  assert.equal(empty.ok, false);
  assert.equal(empty.error.code, 'INVALID_INPUT');
  const snap = await handleRequest(store, 'snapshot', {});
  assert.equal(snap.value.snapshot.events.length, 2);
});

test('host plugin exports wire RPC and tools into the DSH context', async (t) => {
  const { dir } = await setup(t);
  const mod = await import('../index.js');
  assert.equal(mod.name, 'dsh-calendar');
  assert.deepEqual(mod.inject, ['tools', 'connection']);
  assert.equal(typeof mod.apply, 'function');

  const registered = [];
  const disposedTools = [];
  let cleanup = null;
  let captured = null;
  let rpcDisposed = 0;
  const ctx = {
    connection: { rpc: { handle(channel, handler) { captured = { channel, handler }; return async () => { rpcDisposed += 1; }; } } },
    tools: { register(definition) { registered.push(definition); return () => { disposedTools.push(definition.name); }; } },
    effect(callback) { cleanup = callback(); },
  };
  await mod.apply(ctx, { dataDir: dir });
  assert.equal(captured.channel, CHANNEL);
  assert.equal(captured.channel, '/dsh-calendar');
  assert.deepEqual(registered.map((tool) => tool.name).sort(), [
    'calendar_create_calendar', 'calendar_create_event', 'calendar_delete_calendar',
    'calendar_delete_event', 'calendar_find_free_time', 'calendar_list_calendars',
    'calendar_list_events', 'calendar_set_default_calendar', 'calendar_update_calendar',
    'calendar_update_event',
  ]);
  assert.ok(registered.every((tool) => typeof tool.execute === 'function' && typeof tool.output.render === 'function'));
  assert.equal(typeof cleanup, 'function');

  const handler = captured.handler;
  const signal = new AbortController().signal;
  const ping = await handler('ping', {}, signal, null);
  assert.equal(ping.ok, true);
  assert.equal(ping.value.version, '0.1.0');

  const createTool = registered.find((tool) => tool.name === 'calendar_create_event');
  const created = await createTool.execute({ title: '模型创建的会议', start: '2026-12-21T15:00', end: '2026-12-21T16:00', reminders: [5] });
  assert.equal(created.ok, true);
  assert.equal(created.event.title, '模型创建的会议');
  const id = created.event.id;
  const rendered = createTool.output.render({}, created);
  assert.equal(rendered[0].type, 'text');
  assert.match(rendered[0].text, /模型创建的会议/);

  const listCalendarsTool = registered.find((tool) => tool.name === 'calendar_list_calendars');
  const calendars = await listCalendarsTool.execute({});
  assert.equal(calendars.calendars.length, 1);
  assert.equal(calendars.defaultCalendarId, calendars.calendars[0].id);
  assert.equal(calendars.calendars[0].eventCount, 1);

  const listTool = registered.find((tool) => tool.name === 'calendar_list_events');
  const listed = await listTool.execute({ start: '2026-12-21', end: '2026-12-22' });
  assert.equal(listed.total, 1);
  assert.equal(listed.events[0].eventId, id);
  assert.equal(listed.events[0].start, '2026-12-21T15:00:00');
  const queried = await listTool.execute({ start: '2026-12-21', end: '2026-12-22', query: '不存在' });
  assert.equal(queried.total, 0);

  const freeTool = registered.find((tool) => tool.name === 'calendar_find_free_time');
  const free = await freeTool.execute({ start: '2026-12-21', end: '2026-12-22', minMinutes: 30 });
  assert.equal(free.ok, true);
  assert.deepEqual(free.slots.map((slot) => [slot.start, slot.end]), [
    ['2026-12-21T09:00:00', '2026-12-21T15:00:00'],
    ['2026-12-21T16:00:00', '2026-12-21T18:00:00'],
  ]);
  const freeWithShortWindow = await freeTool.execute({ start: '2026-12-21T15:30:00', end: '2026-12-21T15:45:00' });
  assert.equal(freeWithShortWindow.total, 0);
  await assert.rejects(freeTool.execute({ start: '2026-12-21', end: '2026-12-22', dayStart: '18:00', dayEnd: '09:00' }), /dayEnd/);

  const updateTool = registered.find((tool) => tool.name === 'calendar_update_event');
  const updated = await updateTool.execute({ id, patch: { title: '改个名字', location: '3F' } });
  assert.equal(updated.ok, true);
  assert.equal(updated.event.title, '改个名字');

  // The model can see work created from RPC and vice versa.
  const snapshot = await handler('snapshot', {}, signal, null);
  assert.equal(snapshot.value.snapshot.events[0].location, '3F');

  const deleteTool = registered.find((tool) => tool.name === 'calendar_delete_event');
  const deleted = await deleteTool.execute({ id });
  assert.equal(deleted.ok, true);
  assert.equal(deleted.deleted, 'series');
  await assert.rejects(() => deleteTool.execute({ id }), /找不到事件/);

  await cleanup();
  assert.equal(rpcDisposed, 1);
  assert.equal(disposedTools.length, 10);
});

test('multiple calendars: lifecycle, default protection, event inheritance and filtered occurrences', async (t) => {
  const { store } = await setup(t);
  const initial = await handleRequest(store, 'snapshot', {});
  assert.equal(initial.ok, true);
  assert.equal(initial.value.snapshot.calendars.length, 1);
  const primary = initial.value.snapshot.calendars[0];
  assert.equal(initial.value.snapshot.settings.defaultCalendarId, primary.id);

  const work = await handleRequest(store, 'calendar.create', { name: '工作', color: 'rose' });
  assert.equal(work.ok, true);
  assert.equal(work.value.calendar.name, '工作');
  assert.equal(work.value.calendar.color, 'rose');
  assert.equal(work.value.calendar.visible, true);
  assert.equal(work.value.calendars.length, 2);
  const workId = work.value.calendar.id;

  const duplicate = await handleRequest(store, 'calendar.create', { name: '工作', color: 'blue' });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.error.code, 'CONFLICT');
  const badColor = await handleRequest(store, 'calendar.create', { name: '其他', color: 'black' });
  assert.equal(badColor.ok, false);

  const workEvent = await handleRequest(store, 'event.create', {
    title: '工作评审', start: '2026-12-21T10:00', end: '2026-12-21T11:00', calendarId: workId,
  });
  assert.equal(workEvent.ok, true);
  assert.equal(workEvent.value.event.calendarId, workId);
  assert.equal(workEvent.value.event.color, 'rose');
  const unknownCalendar = await handleRequest(store, 'event.create', {
    title: '无处安放', start: '2026-12-21T12:00', end: '2026-12-21T13:00', calendarId: 'cal_missing',
  });
  assert.equal(unknownCalendar.ok, false);

  const setDefault = await handleRequest(store, 'calendar.setDefault', { id: workId });
  assert.equal(setDefault.ok, true);
  assert.equal(setDefault.value.settings.defaultCalendarId, workId);

  const implicit = await handleRequest(store, 'event.create', {
    title: '沿用默认日历', start: '2026-12-21T14:00', end: '2026-12-21T15:00',
  });
  assert.equal(implicit.value.event.calendarId, workId);
  assert.equal(implicit.value.event.color, 'rose');

  const updated = await handleRequest(store, 'calendar.update', {
    id: workId, patch: { name: '工作项目', color: 'violet', visible: false },
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.value.calendar.name, '工作项目');
  assert.equal(updated.value.calendar.color, 'violet');
  assert.equal(updated.value.calendar.visible, false);
  assert.equal(updated.value.updatedEvents, 2);
  const snap = await handleRequest(store, 'snapshot', {});
  assert.equal(snap.value.snapshot.events.find((event) => event.id === workEvent.value.event.id).color, 'violet');
  assert.equal(snap.value.snapshot.settings.defaultCalendarId, workId);

  const startMs = new Date(2026, 11, 21).getTime();
  const occurrences = await handleRequest(store, 'occurrences.list', {
    startMs, endMs: startMs + 86_400_000,
  });
  assert.equal(occurrences.ok, true);
  assert.equal(occurrences.value.occurrences.length, 2);
  assert.ok(occurrences.value.occurrences.every((occ) => occ.calendarId === workId && occ.color === 'violet'));

  const deleteDefault = await handleRequest(store, 'calendar.delete', { id: workId });
  assert.equal(deleteDefault.ok, false);
  assert.equal(deleteDefault.error.code, 'PROTECTED_CALENDAR');
  const renameDefault = await handleRequest(store, 'calendar.update', { id: workId, patch: { visible: true } });
  assert.equal(renameDefault.ok, true);
  await handleRequest(store, 'calendar.setDefault', { id: primary.id });
  const removed = await handleRequest(store, 'calendar.delete', { id: workId });
  assert.equal(removed.ok, true);
  assert.equal(removed.value.deletedEvents, 2);
  assert.equal(removed.value.calendars.length, 1);
  const remaining = await handleRequest(store, 'snapshot', {});
  assert.equal(remaining.value.snapshot.events.length, 0);
  assert.equal(remaining.value.snapshot.settings.defaultCalendarId, primary.id);
});

test('occurrences.list expands a recurring series inside the requested range', async (t) => {
  const { store } = await setup(t);
  await handleRequest(store, 'event.create', {
    title: '每周站会', start: '2026-12-21T09:30', end: '2026-12-21T10:00',
    recurrence: { freq: 'weekly', interval: 1, daysOfWeek: [1], endType: 'count', count: 3 },
  });
  const startMs = new Date(2026, 11, 20).getTime();
  const endMs = new Date(2027, 0, 11).getTime();
  const result = await handleRequest(store, 'occurrences.list', { startMs, endMs });
  assert.equal(result.ok, true);
  assert.equal(result.value.occurrences.length, 3);
  assert.deepEqual(result.value.occurrences.map((occ) => occ.startStamp), [
    '2026-12-21T09:30:00', '2026-12-28T09:30:00', '2027-01-04T09:30:00',
  ]);
  assert.equal(result.value.occurrences[0].eventId.length, 36);
  assert.match(result.value.occurrences[0].occurrenceId, /\|2026-12-21T09:30:00$/);
  assert.equal(typeof result.value.timeZone, 'string');
  assert.equal(result.value.now, base);

  const bad = await handleRequest(store, 'occurrences.list', { startMs: endMs, endMs: startMs });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'INVALID_INPUT');
  const tooWide = await handleRequest(store, 'occurrences.list', { startMs, endMs: startMs + 900 * 86_400_000 });
  assert.equal(tooWide.ok, false);
  assert.equal(tooWide.error.code, 'INVALID_INPUT');
});
