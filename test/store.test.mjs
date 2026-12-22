import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const E = require('../lib/engine.cjs');
const { CalendarStore, CalendarError, normalizeEvent } = require('../lib/store.cjs');

const base = new Date(2026, 11, 21, 10, 0, 0).getTime();

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-calendar-test-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  const clock = { t: base };
  const store = new CalendarStore({ dataDir: dir, now: () => clock.t });
  await store.init();
  return { dir, clock, store };
}

async function rejectsWith(promise, code) {
  await assert.rejects(promise, (error) => error instanceof CalendarError && error.code === code);
}

test('create, defaults, validation and persistence', async (t) => {
  const { dir, store } = await setup(t);
  const { event } = await store.createEvent({
    title: '  项目评审  ', start: '2026-12-21T14:00', end: '2026-12-21T15:00', description: '带材料',
  });
  assert.equal(event.title, '项目评审');
  assert.equal(event.start, '2026-12-21T14:00:00');
  assert.equal(event.end, '2026-12-21T15:00:00');
  assert.equal(event.color, 'blue');
  assert.deepEqual(event.reminders, [10]);
  assert.equal(event.recurrence, null);
  assert.deepEqual(event.exdates, []);
  assert.equal(event.allDay, false);
  assert.match(event.id, /^[0-9a-f-]{36}$/);

  const { event: allDay } = await store.createEvent({ title: '休假', start: '2026-12-22', end: '2026-12-24', allDay: true });
  assert.deepEqual(allDay.reminders, []);
  assert.equal(allDay.start, '2026-12-22');

  await rejectsWith(store.createEvent({ title: '  ', start: '2026-12-21T14:00', end: '2026-12-21T15:00' }), 'INVALID_INPUT');
  await rejectsWith(store.createEvent({ title: '倒序', start: '2026-12-21T15:00', end: '2026-12-21T14:00' }), 'INVALID_INPUT');
  await rejectsWith(store.createEvent({ title: '同日全天', start: '2026-12-22', end: '2026-12-22', allDay: true }), 'INVALID_INPUT');
  await rejectsWith(store.createEvent({ title: '错颜色', start: '2026-12-21T14:00', end: '2026-12-21T15:00', color: 'pink' }), 'INVALID_INPUT');
  await rejectsWith(store.createEvent({ title: '错提醒', start: '2026-12-21T14:00', end: '2026-12-21T15:00', reminders: [99999] }), 'INVALID_INPUT');
  await rejectsWith(store.createEvent({ title: '错重复', start: '2026-12-21T14:00', end: '2026-12-21T15:00', recurrence: { freq: 'weekly', endType: 'count', count: 0 } }), 'INVALID_INPUT');
  await rejectsWith(store.createEvent({ title: '错结束', start: '2026-12-21T14:00', end: '2026-12-21T15:00', recurrence: { freq: 'daily', endType: 'until', until: '2026-12-20' } }), 'INVALID_INPUT');

  await store.saveSettings({ defaultReminders: [5, 0], defaultDuration: 30 });
  const { event: timed2 } = await store.createEvent({ title: '设置生效', start: '2026-12-23T09:00', end: '2026-12-23T09:30' });
  assert.deepEqual(timed2.reminders, [0, 5]);
  await rejectsWith(store.saveSettings({ weekStart: 3 }), 'INVALID_INPUT');
  await rejectsWith(store.saveSettings({ defaultDuration: 1 }), 'INVALID_INPUT');

  await store.flush();
  const reloaded = new CalendarStore({ dataDir: dir, now: () => base });
  await reloaded.init();
  assert.equal(reloaded.getEvents().length, 3);
  assert.deepEqual(reloaded.getSettings().defaultReminders, [0, 5]);
  assert.equal(reloaded.getSettings().defaultDuration, 30);
  assert.equal(reloaded.lastLoadWarning, null);
});

test('editing one occurrence creates an override and deleting handles series', async (t) => {
  const { store } = await setup(t);
  const { event: master } = await store.createEvent({
    title: '周会', start: '2026-12-21T09:00', end: '2026-12-21T10:00',
    recurrence: { freq: 'weekly', interval: 1, daysOfWeek: [1], endType: 'count', count: 4 },
  });
  const from = E.localWallToMs('2026-12-20T00:00:00');
  const to = E.localWallToMs('2027-02-01T00:00:00');
  assert.equal(E.listOccurrences(store.getEvents(), from, to).length, 4);

  const { event: override } = await store.updateEvent(master.id, {
    title: '周会（改期）', start: '2026-12-28T11:00', end: '2026-12-28T12:00',
  }, { scope: 'instance', originalStart: '2026-12-28T09:00:00' });
  assert.equal(override.title, '周会（改期）');
  assert.equal(override.start, '2026-12-28T11:00:00');
  assert.equal(override.recurrence, null);
  assert.equal(override.parentId, master.id);
  assert.equal(override.originalStart, '2026-12-28T09:00:00');
  assert.deepEqual(override.reminders, [10]);
  const updatedMaster = store.getEvents().find((event) => event.id === master.id);
  assert.deepEqual(updatedMaster.exdates, ['2026-12-28T09:00:00']);

  let occ = E.listOccurrences(store.getEvents(), from, to);
  assert.equal(occ.length, 4);
  assert.equal(occ.filter((o) => o.title === '周会').length, 3);
  assert.equal(occ.find((o) => o.title === '周会（改期）').startStamp, '2026-12-28T11:00:00');

  await store.updateEvent(master.id, { title: '周会·新', location: '会议室' }, { scope: 'all' });
  assert.equal(store.getEvents().find((event) => event.id === override.id).title, '周会（改期）');
  assert.equal(store.getEvents().find((event) => event.id === master.id).title, '周会·新');
  occ = E.listOccurrences(store.getEvents(), from, to);
  assert.equal(occ.length, 4);
  assert.equal(occ.filter((o) => o.title === '周会·新').length, 3);

  await store.updateEvent(override.id, { location: '线上' });
  assert.equal(store.getEvents().find((event) => event.id === override.id).location, '线上');

  await rejectsWith(store.updateEvent(master.id, { title: 'X' }, { scope: 'instance', originalStart: '2026-12-28T09:00:00' }), 'NOT_FOUND');
  await rejectsWith(store.updateEvent(master.id, { title: 'X' }, { scope: 'instance', originalStart: '2026-12-28T10:00:00' }), 'INVALID_INPUT');

  const deletedOne = await store.deleteEvent(master.id, { scope: 'instance', originalStart: '2027-01-04T09:00:00' });
  assert.equal(deletedOne.deleted, 'instance');
  occ = E.listOccurrences(store.getEvents(), from, to);
  assert.deepEqual(occ.map((o) => o.startStamp).sort(), ['2026-12-21T09:00:00', '2026-12-28T11:00:00', '2027-01-11T09:00:00']);

  await store.deleteEvent(master.id, { scope: 'all' });
  assert.equal(store.getEvents().length, 0);
  assert.equal(E.listOccurrences(store.getEvents(), from, to).length, 0);

  await rejectsWith(store.deleteEvent(master.id), 'NOT_FOUND');
  await rejectsWith(store.updateEvent('missing', { title: 'x' }), 'NOT_FOUND');
});

test('master time edits remap exdates and all-day toggle works', async (t) => {
  const { store } = await setup(t);
  const { event: master } = await store.createEvent({
    title: '站会', start: '2026-12-21T09:00', end: '2026-12-21T09:15',
    recurrence: { freq: 'daily', endType: 'count', count: 3 }, exdates: ['2026-12-22T09:00:00'],
  });
  const { event: updated } = await store.updateEvent(master.id, { start: '2026-12-21T10:00', end: '2026-12-21T10:30' });
  assert.deepEqual(updated.exdates, ['2026-12-22T10:00:00']);
  const occ = E.listOccurrences(store.getEvents(), E.localWallToMs('2026-12-20T00:00:00'), E.localWallToMs('2026-12-31T00:00:00'));
  assert.deepEqual(occ.map((o) => o.startStamp), ['2026-12-21T10:00:00', '2026-12-23T10:00:00']);

  const { event: allDay } = await store.createEvent({ title: '纪念日', start: '2026-12-25', end: '2026-12-26', allDay: true });
  const { event: toAllDay } = await store.updateEvent(master.id, { allDay: true, start: '2026-12-21', end: '2026-12-22' });
  assert.equal(toAllDay.allDay, true);
  assert.equal(toAllDay.start, '2026-12-21');
  assert.equal(toAllDay.end, '2026-12-22');
  assert.deepEqual(toAllDay.exdates, ['2026-12-22']);
  assert.equal(allDay.id.length, 36);
});

test('reminders fire once, can be snoozed and dismissed', async (t) => {
  const { clock, store } = await setup(t);
  const { event } = await store.createEvent({ title: '电话', start: '2026-12-21T10:09', end: '2026-12-21T10:39', reminders: [10] });
  const rid = `${event.id}|2026-12-21T10:09:00|10`;
  const first = await store.pollReminders(clock.t);
  assert.equal(first.reminders.length, 1);
  assert.equal(first.reminders[0].rid, rid);
  assert.equal(first.reminders[0].title, '电话');
  assert.equal(first.reminders[0].triggerMs, new Date(2026, 11, 21, 9, 59, 0).getTime());
  assert.equal((await store.pollReminders(clock.t)).reminders.length, 0);

  const snoozed = await store.snoozeReminder(rid, 5);
  assert.equal(snoozed.snoozedUntil, base + 5 * E.MS_MINUTE);
  clock.t = base + 4 * E.MS_MINUTE;
  assert.equal((await store.pollReminders(clock.t)).reminders.length, 0);
  clock.t = base + 5 * E.MS_MINUTE;
  const again = await store.pollReminders(clock.t);
  assert.equal(again.reminders.length, 1);
  assert.equal(again.reminders[0].rid, rid);
  assert.equal((await store.pollReminders(clock.t)).reminders.length, 0);

  await store.dismissReminder(rid);
  assert.equal((await store.pollReminders(clock.t + 60_000)).reminders.length, 0);
  await rejectsWith(store.snoozeReminder(rid, 5), 'NOT_FOUND');
  await rejectsWith(store.snoozeReminder(rid, 7), 'INVALID_INPUT');
  await rejectsWith(store.snoozeReminder('bad', 5), 'INVALID_INPUT');
});

test('reminders respect the 30-minute grace window and multiple offsets', async (t) => {
  const { clock, store } = await setup(t);
  await store.createEvent({ title: '太久以前', start: '2026-12-21T09:20', end: '2026-12-21T09:50', reminders: [0] });
  const { event } = await store.createEvent({ title: '两条提醒', start: '2026-12-21T10:20', end: '2026-12-21T11:00', reminders: [0, 10] });
  // At 10:00 the 10-minute reminder (trigger 10:10? no: start 10:20 - 10 = 10:10) is not due yet.
  assert.equal((await store.pollReminders(clock.t)).reminders.length, 0);
  clock.t = new Date(2026, 11, 21, 10, 10, 0).getTime();
  const a = await store.pollReminders(clock.t);
  assert.equal(a.reminders.length, 1);
  assert.equal(a.reminders[0].offsetMinutes, 10);
  assert.equal(a.reminders[0].rid, `${event.id}|2026-12-21T10:20:00|10`);
  clock.t = new Date(2026, 11, 21, 10, 20, 0).getTime();
  const b = await store.pollReminders(clock.t);
  assert.equal(b.reminders.length, 1);
  assert.equal(b.reminders[0].offsetMinutes, 0);
  assert.equal((await store.pollReminders(clock.t)).reminders.length, 0);
  // A reminder snoozed past its grace window still fires.
  await store.snoozeReminder(b.reminders[0].rid, 60);
  clock.t += 60 * E.MS_MINUTE;
  const c = await store.pollReminders(clock.t);
  assert.equal(c.reminders.length, 1);
  assert.equal(c.reminders[0].offsetMinutes, 0);
});

test('importCandidates deduplicates by UID and signature and reports invalid rows', async (t) => {
  const { store } = await setup(t);
  const result = await store.importCandidates([
    { title: '导入 A', start: '2026-12-25T09:00', end: '2026-12-25T10:00', allDay: false, reminders: [0], uid: 'uid-a' },
    { title: '导入 A（同 UID）', start: '2026-12-26T09:00', end: '2026-12-26T10:00', allDay: false, reminders: [0], uid: 'uid-a' },
    { title: '导入 B', start: '2026-12-27', end: '2026-12-28', allDay: true, reminders: [], uid: 'uid-b' },
    { title: '坏日期', start: '2026-01-01', end: '2025-12-31', allDay: true, reminders: [] },
    { title: '导入 B', start: '2026-12-27', end: '2026-12-28', allDay: true, reminders: [] },
  ]);
  assert.equal(result.imported, 2);
  assert.equal(result.skipped, 3);
  assert.equal(result.warnings.length, 3);
  assert.equal(store.getEvents().length, 2);
  const again = await store.importCandidates([{ title: '导入 A', start: '2026-12-25T09:00', end: '2026-12-25T10:00', allDay: false, reminders: [0], uid: 'uid-a' }]);
  assert.equal(again.imported, 0);
  assert.equal(again.skipped, 1);
  const occ = E.listOccurrences(store.getEvents(), E.localWallToMs('2026-12-24T00:00:00'), E.localWallToMs('2026-12-30T00:00:00'));
  assert.equal(occ.length, 2);
});

test('corrupt JSON is backed up and invalid records are skipped on load', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-calendar-corrupt-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  await fs.writeFile(path.join(dir, 'calendar.json'), '{ not json', 'utf8');
  const store = new CalendarStore({ dataDir: dir, now: () => base });
  await store.init();
  assert.equal(store.getEvents().length, 0);
  assert.match(store.lastLoadWarning, /损坏/);
  const files = await fs.readdir(dir);
  assert.ok(files.some((name) => name.startsWith('calendar.json.corrupt-')));
  const { event } = await store.createEvent({ title: '恢复后', start: '2026-12-21T12:00', end: '2026-12-21T13:00' });
  assert.equal(event.title, '恢复后');

  const dir2 = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-calendar-partial-'));
  t.after(async () => { await fs.rm(dir2, { recursive: true, force: true }); });
  const good = normalizeEvent({ title: '好事件', start: '2026-12-21T12:00', end: '2026-12-21T13:00', allDay: false }, { defaultReminders: [10] });
  await fs.writeFile(path.join(dir2, 'calendar.json'), JSON.stringify({ version: 1, events: [good, { title: '坏事件' }], settings: {}, reminderState: {} }), 'utf8');
  const store2 = new CalendarStore({ dataDir: dir2, now: () => base });
  await store2.init();
  assert.equal(store2.getEvents().length, 1);
  assert.match(store2.lastLoadWarning, /已跳过/);
});

test('default data directory follows DSH_HOME rather than the shell-only profile variable', () => {
  const savedHome = process.env.DSH_HOME;
  const savedProfileDir = process.env.DSH_PROFILE_DIR;
  const savedProfile = process.env.DSH_PROFILE;
  const home = path.join(os.tmpdir(), 'dsh-home-calendar-path-test');
  const profileDir = path.join(os.tmpdir(), 'dsh-profile-calendar-path-test');
  try {
    process.env.DSH_HOME = home;
    process.env.DSH_PROFILE_DIR = profileDir;
    delete process.env.DSH_PROFILE;
    const store = new CalendarStore();
    assert.equal(store.dataDir, path.join(home, 'data', 'dsh-calendar'));
    assert.equal(store.file, path.join(home, 'data', 'dsh-calendar', 'calendar.json'));
    const explicit = new CalendarStore({ dataDir: path.join(home, 'custom') });
    assert.equal(explicit.file, path.join(home, 'custom', 'calendar.json'));
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = savedHome;
    if (savedProfileDir === undefined) delete process.env.DSH_PROFILE_DIR; else process.env.DSH_PROFILE_DIR = savedProfileDir;
    if (savedProfile === undefined) delete process.env.DSH_PROFILE; else process.env.DSH_PROFILE = savedProfile;
  }
});
