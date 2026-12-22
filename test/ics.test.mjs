import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const E = require('../lib/engine.cjs');
const { exportIcs, parseIcs, foldLine } = require('../lib/ics.cjs');

const base = new Date(2026, 11, 21, 10, 0, 0).getTime();
const iso = new Date(base).toISOString();

function sampleEvents() {
  return [
    {
      id: 'e1', title: '评审, 含分号; 换行\n第二行 \\ slash', start: '2026-12-21T09:30:00', end: '2026-12-21T10:45:00',
      allDay: false, description: '多行描述\nemoji 🎉，还有很长的中文内容用于测试折行：一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十',
      location: 'A楼, 会议室 1; 3F', color: 'tomato',
      recurrence: { freq: 'weekly', interval: 2, daysOfWeek: [1, 3], endType: 'until', until: '2027-02-28' },
      exdates: ['2026-12-23T09:30:00'], reminders: [0, 10, 60], createdAt: iso, updatedAt: iso,
    },
    {
      id: 'e2', title: '春节', start: '2027-02-06', end: '2027-02-13', allDay: true,
      description: '', location: '', color: 'mint', recurrence: null, exdates: [], reminders: [1440], createdAt: iso, updatedAt: iso,
    },
    {
      id: 'e3', title: '倒计时', start: '2026-12-31T23:30:00', end: '2027-01-01T00:30:00', allDay: false,
      description: '跨年', location: '家', color: 'violet',
      recurrence: { freq: 'monthly', interval: 1, endType: 'count', count: 6 }, exdates: [], reminders: [30], createdAt: iso, updatedAt: iso,
    },
  ];
}

test('ICS export folds at 75 octets and round-trips events', () => {
  const events = sampleEvents();
  const ics = exportIcs(events, { now: base });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  for (const line of ics.split('\r\n')) {
    assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `line too long (${Buffer.byteLength(line, 'utf8')} bytes): ${line}`);
  }
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 3);
  assert.equal((ics.match(/BEGIN:VALARM/g) || []).length, 5);
  assert.match(ics, /RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20270228T155959Z/);
  assert.match(ics, /EXDATE:20261223T093000/);
  assert.match(ics, /DTSTART;VALUE=DATE:20270206/);
  assert.match(ics, /DTEND;VALUE=DATE:20270213/);
  assert.match(ics, /X-DSH-COLOR:tomato/);
  assert.match(ics, /TRIGGER:-PT1440M/);

  const parsed = parseIcs(ics, { now: base });
  assert.equal(parsed.skipped, 0);
  assert.deepEqual(parsed.warnings, []);
  assert.equal(parsed.candidates.length, 3);
  for (const original of events) {
    const candidate = parsed.candidates.find((item) => item.uid === `${original.id}@dsh-calendar`);
    assert.ok(candidate, `candidate for ${original.id}`);
    for (const key of ['title', 'start', 'end', 'allDay', 'description', 'location', 'color', 'recurrence', 'exdates', 'reminders']) {
      assert.deepEqual(candidate[key], original[key], `${original.id}.${key}`);
    }
  }
});

test('foldLine never splits a multibyte character', () => {
  const folded = foldLine(`SUMMARY:${'汉'.repeat(40)}`);
  for (const line of folded.split('\r\n')) assert.ok(Buffer.byteLength(line, 'utf8') <= 75);
  const unfolded = folded.replace(/\r\n /g, '');
  assert.equal(unfolded, `SUMMARY:${'汉'.repeat(40)}`);
});

test('ICS parses TZID, UTC and floating times into local wall clock', () => {
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//EN',
    'BEGIN:VEVENT', 'UID:tz-1', 'DTSTART;TZID=America/New_York:20260305T090000', 'DTEND;TZID=America/New_York:20260305T103000', 'SUMMARY:NY call', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:utc-1', 'DTSTART:20260305T140000Z', 'DTEND:20260305T150000Z', 'SUMMARY:UTC event', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:float-1', 'DTSTART:20260305T140000', 'DTEND:20260305T150000', 'SUMMARY:Floating event', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const { candidates, warnings } = parseIcs(ics);
  assert.deepEqual(warnings, []);
  assert.equal(candidates.length, 3);
  const ny = candidates.find((c) => c.uid === 'tz-1');
  assert.equal(ny.start, E.msToLocalStamp(Date.UTC(2026, 2, 5, 14, 0, 0)));
  assert.equal(ny.end, E.msToLocalStamp(Date.UTC(2026, 2, 5, 15, 30, 0)));
  const utc = candidates.find((c) => c.uid === 'utc-1');
  assert.equal(utc.start, E.msToLocalStamp(Date.UTC(2026, 2, 5, 14, 0, 0)));
  const floating = candidates.find((c) => c.uid === 'float-1');
  assert.equal(floating.start, '2026-03-05T14:00:00');
});

test('ICS reads folded lines, alarms, escapes and missing DTEND defaults', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:alarm-1',
    'DTSTART:20261221T090000',
    'SUMMARY:带提醒的会议; 含\\,逗号以及很长很长的标题',
    ' 续行内容\\n第二行',
    'DESCRIPTION:第一行\\n第二行\\;带分号',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15M', 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-P1D', 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER;RELATED=END:-PT5M', 'END:VALARM',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:PT10M', 'END:VALARM',
    'END:VEVENT',
    'BEGIN:VEVENT', 'UID:noend-1', 'DTSTART:20261221T120000', 'SUMMARY:没有结束时间', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const { candidates, warnings, skipped } = parseIcs(ics);
  assert.equal(skipped, 0);
  assert.equal(candidates.length, 2);
  const alarm = candidates.find((c) => c.uid === 'alarm-1');
  assert.equal(alarm.title, '带提醒的会议; 含,逗号以及很长很长的标题续行内容\n第二行');
  assert.equal(alarm.description, '第一行\n第二行;带分号');
  assert.deepEqual(alarm.reminders, [15, 1440]);
  assert.equal(alarm.end, '2026-12-21T10:00:00');
  assert.equal(warnings.filter((w) => w.includes('结束前提醒')).length, 1);
  assert.equal(warnings.filter((w) => w.includes('开始后提醒')).length, 1);
  const noEnd = candidates.find((c) => c.uid === 'noend-1');
  assert.equal(noEnd.start, '2026-12-21T12:00:00');
  assert.equal(noEnd.end, '2026-12-21T13:00:00');
  assert.ok(warnings.some((w) => w.includes('缺少 DTEND')));
});

test('RRULE parsing supports BYDAY, COUNT, UNTIL and reports unsupported rules', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'UID:r1', 'DTSTART:20261221T090000', 'DTEND:20261221T100000', 'SUMMARY:Weekly',
    'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE,FR;COUNT=5', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:r2', 'DTSTART;VALUE=DATE:20270101', 'DTEND;VALUE=DATE:20270102', 'SUMMARY:Yearly',
    'RRULE:FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=1;UNTIL=20300101', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:r3', 'DTSTART:20261221T090000', 'DTEND:20261221T100000', 'SUMMARY:Unsupported',
    'RRULE:FREQ=WEEKLY;COUNT=3;BYSETPOS=1', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const { candidates, warnings } = parseIcs(ics);
  const weekly = candidates.find((c) => c.uid === 'r1');
  assert.deepEqual(weekly.recurrence, { freq: 'weekly', interval: 2, endType: 'count', count: 5, daysOfWeek: [1, 3, 5] });
  const yearly = candidates.find((c) => c.uid === 'r2');
  assert.deepEqual(yearly.recurrence, { freq: 'yearly', interval: 1, endType: 'until', until: '2030-01-01' });
  const unsupported = candidates.find((c) => c.uid === 'r3');
  assert.equal(unsupported.recurrence.freq, 'weekly');
  assert.ok(warnings.some((w) => w.includes('BYSETPOS')));
});

test('RECURRENCE-ID overrides exclude the original occurrence and import separately', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'UID:series-1', 'DTSTART:20261221T090000', 'DTEND:20261221T100000', 'SUMMARY:周会',
    'RRULE:FREQ=WEEKLY;COUNT=4', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:series-1', 'RECURRENCE-ID:20261228T090000', 'DTSTART:20261228T110000', 'DTEND:20261228T120000', 'SUMMARY:周会（改期）', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const { candidates } = parseIcs(ics);
  assert.equal(candidates.length, 2);
  const master = candidates.find((c) => c.uid === 'series-1');
  const override = candidates.find((c) => c.uid.startsWith('series-1#override-'));
  assert.deepEqual(master.exdates, ['2026-12-28T09:00:00']);
  assert.equal(override.recurrence, null);
  assert.equal(override.title, '周会（改期）');
  assert.equal(override.start, '2026-12-28T11:00:00');
  assert.equal(override._recurrenceId, undefined);
});

test('invalid calendar files produce a readable error', () => {
  assert.throws(() => parseIcs('not an ics file'), /VCALENDAR/);
  const { candidates, warnings, skipped } = parseIcs('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nSUMMARY:No dates\r\nEND:VEVENT\r\nEND:VCALENDAR');
  assert.equal(candidates.length, 0);
  assert.equal(skipped, 1);
  assert.ok(warnings[0].includes('缺少 DTSTART'));
});
