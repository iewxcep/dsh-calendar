import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const E = require('../lib/engine.cjs');

test('date key arithmetic handles month/year boundaries and clamping', () => {
  assert.equal(E.addDaysKey('2026-12-31', 1), '2027-01-01');
  assert.equal(E.addDaysKey('2028-03-01', -1), '2028-02-29');
  assert.equal(E.addDaysKey('2026-03-01', -1), '2026-02-28');
  assert.equal(E.addMonthsKey('2026-01-31', 1), '2026-02-28');
  assert.equal(E.addMonthsKey('2028-01-31', 1), '2028-02-29');
  assert.equal(E.addMonthsKey('2026-12-15', 1), '2027-01-15');
  assert.equal(E.weekdayOfDateKey('2026-12-21'), 1);
  assert.equal(E.weekdayOfDateKey('2026-12-20'), 0);
  assert.equal(E.startOfWeekKey('2026-12-20', 1), '2026-12-14');
  assert.equal(E.startOfWeekKey('2026-12-20', 0), '2026-12-20');
  assert.equal(E.daysBetweenDateKeys('2026-12-30', '2027-01-02'), 3);
  assert.equal(E.normalizeTimeStamp('2026-03-05T09:30'), '2026-03-05T09:30:00');
  assert.equal(E.normalizeTimeStamp('2026-02-30T09:30'), null);
  assert.equal(E.normalizeTimeStamp('2026-03-05T24:00'), null);
  assert.equal(E.normalizeDateKey('2026-02-29'), null);
  assert.equal(E.normalizeDateKey('2028-02-29'), '2028-02-29');
  assert.equal(E.addMinutesToStamp('2026-12-31T23:55:00', 10), '2027-01-01T00:05:00');
});

function starts(event, from, to) {
  const msOf = (point) => (/^\d{4}-\d{2}-\d{2}$/.test(point) ? E.localDateToMs(point) : E.localWallToMs(point));
  const fromMs = msOf(from);
  return [...E.occurrenceStartStamps(event, msOf(to))].filter((stamp) => {
    const ms = E.startMsOfStamp(event, stamp);
    return ms >= fromMs;
  });
}

test('weekly recurrence honours BYDAY, interval and COUNT', () => {
  const event = {
    id: 'a', title: '晨会', start: '2026-12-21T09:00:00', end: '2026-12-21T10:00:00', allDay: false,
    recurrence: { freq: 'weekly', interval: 1, daysOfWeek: [1, 3, 5], endType: 'count', count: 6 },
  };
  assert.deepEqual(starts(event, '2026-12-01T00:00:00', '2027-02-01T00:00:00'), [
    '2026-12-21T09:00:00', '2026-12-23T09:00:00', '2026-12-25T09:00:00',
    '2026-12-28T09:00:00', '2026-12-30T09:00:00', '2027-01-01T09:00:00',
  ]);
  event.recurrence.interval = 2;
  assert.deepEqual(starts(event, '2026-12-01T00:00:00', '2027-02-01T00:00:00'), [
    '2026-12-21T09:00:00', '2026-12-23T09:00:00', '2026-12-25T09:00:00',
    '2027-01-04T09:00:00', '2027-01-06T09:00:00', '2027-01-08T09:00:00',
  ]);
});

test('weekly DTSTART is always first even when its weekday is not selected', () => {
  const event = {
    id: 'b', title: 'B', start: '2026-12-21T09:00:00', end: '2026-12-21T10:00:00', allDay: false,
    recurrence: { freq: 'weekly', interval: 1, daysOfWeek: [3], endType: 'count', count: 3 },
  };
  assert.deepEqual(starts(event, '2026-12-01T00:00:00', '2027-02-01T00:00:00'), [
    '2026-12-21T09:00:00', '2026-12-23T09:00:00', '2026-12-30T09:00:00',
  ]);
});

test('daily interval and inclusive UNTIL', () => {
  const event = {
    id: 'c', start: '2026-12-20', end: '2026-12-21', allDay: true,
    recurrence: { freq: 'daily', interval: 2, endType: 'until', until: '2026-12-28' },
  };
  assert.deepEqual(starts(event, '2026-12-01', '2027-01-10'), ['2026-12-20', '2026-12-22', '2026-12-24', '2026-12-26', '2026-12-28']);
});

test('monthly recurrence skips months without the anchor day', () => {
  const event = {
    id: 'd', start: '2026-01-31T08:00:00', end: '2026-01-31T09:00:00', allDay: false,
    recurrence: { freq: 'monthly', interval: 1, endType: 'until', until: '2026-06-30' },
  };
  assert.deepEqual(starts(event, '2026-01-01T00:00:00', '2026-12-31T00:00:00'), [
    '2026-01-31T08:00:00', '2026-03-31T08:00:00', '2026-05-31T08:00:00',
  ]);
  const count = { ...event, recurrence: { freq: 'monthly', interval: 1, endType: 'count', count: 4 } };
  assert.deepEqual(starts(count, '2026-01-01T00:00:00', '2027-12-31T00:00:00'), [
    '2026-01-31T08:00:00', '2026-03-31T08:00:00', '2026-05-31T08:00:00', '2026-07-31T08:00:00',
  ]);
});

test('yearly recurrence handles leap day', () => {
  const event = {
    id: 'e', start: '2024-02-29', end: '2024-03-01', allDay: true,
    recurrence: { freq: 'yearly', interval: 1, endType: 'count', count: 3 },
  };
  assert.deepEqual(starts(event, '2024-01-01', '2050-01-01'), ['2024-02-29', '2028-02-29', '2032-02-29']);
});

test('listOccurrences filters EXDATE, range boundaries and overlaps', () => {
  const weekly = {
    id: 'w', title: '周会', start: '2026-12-21T09:00:00', end: '2026-12-21T10:00:00', allDay: false,
    color: 'blue', reminders: [10],
    recurrence: { freq: 'weekly', interval: 1, endType: 'count', count: 4 },
    exdates: ['2026-12-28T09:00:00'],
  };
  const allDay = { id: 'h', title: '旅行', start: '2026-12-25', end: '2026-12-27', allDay: true, reminders: [] };
  const from = E.localWallToMs('2026-12-21T00:00:00');
  const to = E.localWallToMs('2027-01-11T00:00:00');
  const occ = E.listOccurrences([weekly, allDay], from, to);
  assert.deepEqual(occ.map((o) => [o.title, o.startStamp, o.endStamp]), [
    ['周会', '2026-12-21T09:00:00', '2026-12-21T10:00:00'],
    ['旅行', '2026-12-25', '2026-12-27'],
    ['周会', '2027-01-04T09:00:00', '2027-01-04T10:00:00'],
    ['周会', '2027-01-11T09:00:00', '2027-01-11T10:00:00'],
  ].filter((row) => row[1] < '2027-01-11'));
  assert.equal(occ[1].endMs - occ[1].startMs, 2 * E.MS_DAY);
  // End-exclusive range: an occurrence starting exactly at `to` is excluded.
  const atEnd = E.listOccurrences([weekly], E.localWallToMs('2027-01-04T09:00:00'), E.localWallToMs('2027-01-11T09:00:00'));
  assert.deepEqual(atEnd.map((o) => o.startStamp), ['2027-01-04T09:00:00']);
  // An event that began before the range but overlaps it is still returned.
  const long = { id: 'l', title: '长会', start: '2026-12-20T23:00:00', end: '2026-12-21T02:00:00', allDay: false, reminders: [] };
  const overlap = E.listOccurrences([long], E.localWallToMs('2026-12-21T00:00:00'), E.localWallToMs('2026-12-22T00:00:00'));
  assert.equal(overlap.length, 1);
  assert.equal(overlap[0].startStamp, '2026-12-20T23:00:00');
});

test('timed occurrence keeps wall-clock duration across midnight', () => {
  const event = { id: 'n', title: '夜谈', start: '2026-12-21T23:30:00', end: '2026-12-22T00:30:00', allDay: false };
  const occ = E.occurrenceFromStart(event, '2026-12-21T23:30:00');
  assert.equal(occ.endStamp, '2026-12-22T00:30:00');
  assert.equal(occ.endMs - occ.startMs, 60 * 60 * 1000);
  assert.equal(occ.occurrenceId, 'n|2026-12-21T23:30:00');
});
