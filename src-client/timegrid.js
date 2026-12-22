// Week and day views share one time grid. Timed events are absolutely placed
// on a 24-hour axis; all-day events and multi-day events form a spanning strip
// above it. Overlapping timed events are packed into independent column
// clusters; overlapping strips are packed into horizontal lanes.

const CAL_HOUR_H = 56;
const CAL_TIME_COLUMNS = 24 * 2;

function calMinuteOffsetInDay(ms, dayKey) {
  const start = calDayStartMs(dayKey);
  const end = calDayStartMs(calAddDaysKey(dayKey, 1));
  if (ms <= start) return 0;
  if (ms >= end) return 1440;
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
}

function calLayoutTimedDay(occurrences, dayKey) {
  const items = [];
  for (const occ of occurrences) {
    if (!occ || occ.allDay) continue;
    if (calKeyFromMs(occ.startMs) !== calKeyFromMs(Math.max(occ.startMs, occ.endMs - 1))) continue;
    if (calKeyFromMs(occ.startMs) !== dayKey) continue;
    const startMin = calMinuteOffsetInDay(occ.startMs, dayKey);
    let endMin = calMinuteOffsetInDay(occ.endMs, dayKey);
    if (endMin <= startMin) endMin = Math.min(1440, startMin + 15);
    items.push({ occ, startMin, endMin, col: 0, cols: 1 });
  }
  items.sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin || String(a.occ.title).localeCompare(String(b.occ.title)));

  let active = [];
  let cluster = null;
  const clusters = [];
  for (const item of items) {
    active = active.filter((other) => other.endMin > item.startMin);
    if (active.length === 0) {
      if (cluster) clusters.push(cluster);
      cluster = { items: [], cols: 0 };
    }
    const used = new Set(active.map((other) => other.col));
    let col = 0;
    while (used.has(col)) col += 1;
    item.col = col;
    active.push(item);
    cluster.items.push(item);
    if (col + 1 > cluster.cols) cluster.cols = col + 1;
  }
  if (cluster) clusters.push(cluster);
  for (const c of clusters) for (const item of c.items) item.cols = c.cols;
  return items;
}

function calLayoutStripLanes(strips) {
  const laneEnds = [];
  const ordered = strips.slice().sort((a, b) => a.startCol - b.startCol || b.endCol - a.endCol
    || Number(b.occ.allDay) - Number(a.occ.allDay)
    || String(a.occ.title).localeCompare(String(b.occ.title)));
  for (const strip of ordered) {
    let lane = 0;
    while (lane < laneEnds.length && laneEnds[lane] > strip.startCol) lane += 1;
    strip.lane = lane;
    laneEnds[lane] = strip.endCol;
  }
  return laneEnds.length;
}

function calUtcOffsetLabel() {
  const offset = -new Date().getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return `UTC${sign}${calPad2(Math.floor(abs / 60))}:${calPad2(abs % 60)}`;
}

function TimeGridView(props) {
  const {
    mode, cursorKey, todayKey, nowMs, occurrences, weekStart, timeFormat,
    onOpenOccurrence, onCreateAt, onOpenDay, onMoveOccurrence,
  } = props;
  const days = mode === 'week' ? calWeekKeys(cursorKey, weekStart) : [cursorKey];
  const cols = days.length;
  const rangeEndExclusiveKey = calAddDaysKey(days[cols - 1], 1);
  const scrollRef = React.useRef(null);
  const dateInputRef = React.useRef(null);
  const clickTimerRef = React.useRef(null);
  const [dragDay, setDragDay] = React.useState(null);
  const dragType = 'application/x-dsh-calendar-occ';

  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let minute = 8 * 60;
    if (days.indexOf(todayKey) !== -1) {
      const now = new Date();
      minute = Math.max(0, now.getHours() * 60 + now.getMinutes() - 90);
    }
    el.scrollTop = Math.max(0, (minute / 60) * CAL_HOUR_H);
  }, [mode, cursorKey, weekStart, todayKey]);

  React.useEffect(() => () => {
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
  }, []);

  const strips = [];
  for (const occ of occurrences) {
    if (!occ) continue;
    const startKey = occ.allDay ? occ.startStamp.slice(0, 10) : calKeyFromMs(occ.startMs);
    const lastKey = occ.allDay
      ? calAddDaysKey(occ.endStamp.slice(0, 10), -1)
      : calKeyFromMs(Math.max(occ.startMs, occ.endMs - 1));
    if (!occ.allDay && startKey === lastKey) continue;
    const endExclusive = calAddDaysKey(lastKey, 1);
    const clippedStart = startKey < days[0] ? days[0] : startKey;
    const clippedEnd = endExclusive > rangeEndExclusiveKey ? rangeEndExclusiveKey : endExclusive;
    if (clippedStart >= clippedEnd) continue;
    strips.push({
      occ, startKey, lastKey,
      startCol: calDiffDays(days[0], clippedStart),
      endCol: calDiffDays(days[0], clippedEnd),
    });
  }
  const laneCount = calLayoutStripLanes(strips);
  strips.sort((a, b) => a.lane - b.lane || a.startCol - b.startCol || a.endCol - b.endCol);
  const stripsHeight = Math.max(1, laneCount) * 26 + 6;

  const byDay = new Map(days.map((day) => [day, calLayoutTimedDay(occurrences, day)]));
  const hasAnyOccurrence = strips.length > 0 || days.some((day) => (byDay.get(day) || []).length > 0);
  const hours = Array.from({ length: 24 }, (_, hour) => hour);
  const bodyHeight = 24 * CAL_HOUR_H;

  const nowDate = new Date(nowMs);
  const nowTop = ((nowDate.getHours() * 60 + nowDate.getMinutes() + nowDate.getSeconds() / 60) / 60) * CAL_HOUR_H;
  const showNow = days.includes(todayKey);
  // Double-clicking empty time creates in both week and day views. Week view
  // also keeps its single-click shortcut; the short delay lets a double-click
  // cancel that pending single-click draft and create only once.
  const allowClickCreate = mode === 'week' && Boolean(onCreateAt);

  const minutesAtPointer = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const y = event.clientY - rect.top;
    const minutes = Math.round(((y / CAL_HOUR_H) * 60) / 30) * 30;
    return Math.max(0, Math.min(23 * 60 + 30, minutes));
  };

  const handleColumnClick = (event, dayKey) => {
    if (!allowClickCreate || event.detail > 1) return;
    if (event.target && event.target.closest && event.target.closest('button')) return;
    const minutes = minutesAtPointer(event);
    if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null;
      if (onCreateAt) onCreateAt(dayKey, minutes);
    }, 240);
  };

  const handleColumnDoubleClick = (event, dayKey) => {
    if (!onCreateAt) return;
    if (event.target && event.target.closest && event.target.closest('button')) return;
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    onCreateAt(dayKey, minutesAtPointer(event));
  };

  const handleDragOver = (event, dayKey) => {
    if (!event.dataTransfer || !Array.from(event.dataTransfer.types || []).includes(dragType)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dragDay !== dayKey) setDragDay(dayKey);
  };
  const handleDrop = (event, dayKey) => {
    const id = event.dataTransfer ? event.dataTransfer.getData(dragType) : '';
    const occ = occurrences.find((item) => item && item.occurrenceId === id);
    setDragDay(null);
    if (!occ || !onMoveOccurrence) return;
    event.preventDefault();
    let minutes = null;
    if (!occ.allDay) {
      const rect = event.currentTarget.getBoundingClientRect();
      const y = event.clientY - rect.top;
      minutes = Math.round((((y / CAL_HOUR_H) * 60) / 15)) * 15;
      minutes = Math.max(0, Math.min(24 * 60 - 15, minutes));
    }
    const startDay = occ.allDay ? occ.startStamp.slice(0, 10) : calKeyFromMs(occ.startMs);
    if (minutes === null && startDay === dayKey) return;
    if (minutes !== null) {
      const startMinutes = calMinuteOffsetInDay(occ.startMs, startDay);
      if (startDay === dayKey && Math.abs(startMinutes - minutes) < 1) return;
    }
    onMoveOccurrence(occ, dayKey, minutes);
  };
  const startDrag = (event, occ) => {
    if (event.dataTransfer) {
      event.dataTransfer.setData(dragType, occ.occurrenceId);
      event.dataTransfer.effectAllowed = 'move';
    }
  };

  const headDays = days.map((day) => {
    const p = calParseDateKey(day);
    const isToday = day === todayKey;
    const interactive = mode === 'week';
    return h('button', {
      key: day, type: 'button', className: `cal-tg-dayhead${isToday ? ' is-today' : ''}${mode === 'day' ? ' is-wide' : ''}`,
      title: interactive ? '打开日视图' : undefined,
      'aria-label': `${calDayTitle(day)}${isToday ? '，今天' : ''}${interactive ? '，打开日视图' : ''}`,
      tabIndex: interactive ? 0 : -1,
      onClick: interactive ? () => onOpenDay(day) : undefined,
    },
      h('span', { className: 'cal-tg-weekday' }, mode === 'day' ? calWeekdayName(day) : `周${CAL_WEEKDAYS[calWeekdayOf(day)]}`),
      h('span', { className: 'cal-tg-daynum' + (isToday ? ' is-today' : '') }, p.d),
      mode === 'day' ? h('span', { className: 'cal-tg-dayyear' }, `${p.y}年${p.m}月`) : null);
  });

  return h('div', { className: 'cal-tg-wrap' },
    h('div', { className: 'cal-tg-head' },
      h('div', { className: 'cal-tg-head-gutter' }, h('span', { className: 'cal-tz' }, calUtcOffsetLabel())),
      h('div', { className: 'cal-tg-head-days', style: { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` } }, ...headDays)),
    h('div', { className: 'cal-tg-allday' },
      h('div', { className: 'cal-tg-allday-gutter' }, h('span', null, '全天')),
      h('div', { className: 'cal-tg-allday-body' },
        h('div', { className: 'cal-tg-allday-cols', style: { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` } },
          ...days.map((day) => h('div', { key: day, className: `cal-tg-allday-col${day === todayKey ? ' is-today' : ''}` }))),
        h('div', { className: 'cal-tg-strips', style: { height: `${stripsHeight}px` } },
          ...strips.map((strip) => {
            const occ = strip.occ;
            const label = occ.allDay ? occ.title : `${calCompactClock(occ.startMs, timeFormat)} ${occ.title}`;
            const leftPct = (strip.startCol / cols) * 100;
            const widthPct = ((strip.endCol - strip.startCol) / cols) * 100;
            return h('button', {
              key: `${occ.occurrenceId}-strip`, type: 'button',
              className: `cal-strip cal-c-${occ.color || 'blue'}`,
              style: {
                top: `${strip.lane * 26 + 2}px`,
                left: `calc(${leftPct}% + 3px)`,
                width: `calc(${widthPct}% - 6px)`,
              },
              title: calOccurrenceTooltip(occ, timeFormat),
              'aria-label': `${occ.title}，${calWhenLabel(occ, timeFormat, todayKey)}`,
              draggable: true,
              onDragStart: (event) => startDrag(event, occ),
              onDragEnd: () => setDragDay(null),
              onClick: (event) => { event.stopPropagation(); onOpenOccurrence(occ); },
              onDoubleClick: (event) => event.stopPropagation(),
            },
              h('span', { className: 'cal-strip-dot', 'aria-hidden': 'true' }),
              h('span', { className: 'cal-strip-title' }, label),
              occ.recurrence ? h(CalIcon, { name: 'repeat', size: 11, className: 'cal-strip-repeat' }) : null);
          })))),
    h('div', { className: 'cal-tg-scroll', ref: scrollRef },
      h('div', { className: 'cal-tg-body', style: { height: `${bodyHeight}px` } },
        h('div', { className: 'cal-tg-hours', 'aria-hidden': 'true' },
          ...hours.map((hour) => h('div', { key: hour, className: `cal-tg-hour-label${hour === 0 ? ' is-first' : ''}`, style: { top: hour === 0 ? '4px' : `${hour * CAL_HOUR_H - 6}px` } }, calHourLabel(hour, timeFormat)))),
        h('div', { className: 'cal-tg-columns', style: { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` } },
          ...days.map((day) => h('div', {
            key: day, className: `cal-tg-col${day === todayKey ? ' is-today' : ''}${dragDay === day ? ' is-drag-over' : ''}`,
            onClick: allowClickCreate ? (event) => handleColumnClick(event, day) : undefined,
            onDoubleClick: onCreateAt ? (event) => handleColumnDoubleClick(event, day) : undefined,
            onDragOver: (event) => handleDragOver(event, day),
            onDragLeave: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragDay(null); },
            onDrop: (event) => handleDrop(event, day),
            title: allowClickCreate ? '单击或双击空白时间新建日程' : (onCreateAt ? '双击空白时间新建日程' : undefined),
          },
            ...(byDay.get(day) || []).map((item) => {
              const occ = item.occ;
              const top = (item.startMin / 60) * CAL_HOUR_H;
              const height = Math.max(22, ((item.endMin - item.startMin) / 60) * CAL_HOUR_H - 2);
              const compact = height < 38;
              const roomy = height >= 62;
              return h('button', {
                key: occ.occurrenceId, type: 'button',
                className: `cal-tg-event cal-c-${occ.color || 'blue'}${compact ? ' is-compact' : ''}${roomy ? ' is-roomy' : ''}`,
                style: {
                  top: `${top}px`, height: `${height}px`,
                  left: `calc(${(item.col / item.cols) * 100}% + 2px)`,
                  width: `calc(${(1 / item.cols) * 100}% - 4px)`,
                },
                title: calOccurrenceTooltip(occ, timeFormat),
                'aria-label': `${occ.title}，${calWhenLabel(occ, timeFormat, todayKey)}`,
                draggable: true,
                onDragStart: (event) => startDrag(event, occ),
                onDragEnd: () => setDragDay(null),
                onClick: (event) => { event.stopPropagation(); onOpenOccurrence(occ); },
                onDoubleClick: (event) => event.stopPropagation(),
              },
                h('span', { className: 'cal-tg-event-title-row' },
                  h('span', { className: 'cal-tg-event-title' }, occ.title),
                  occ.recurrence ? h(CalIcon, { name: 'repeat', size: 11, className: 'cal-tg-event-repeat' }) : null),
                h('span', { className: 'cal-tg-event-time' }, `${calClock(occ.startMs, timeFormat)} – ${calClock(occ.endMs, timeFormat)}`),
                roomy ? h('span', { className: 'cal-tg-event-meta' }, occ.reminders && occ.reminders.length ? h(CalIcon, { name: 'bell', size: 11 }) : null) : null,
                roomy && occ.location ? h('span', { className: 'cal-tg-event-loc' }, h(CalIcon, { name: 'mapPin', size: 11 }), h('span', null, occ.location)) : null);
            }))),
          showNow ? h('div', { className: 'cal-now-line', 'aria-hidden': 'true', style: { top: `${nowTop}px` } }) : null),
        mode === 'day' && !hasAnyOccurrence
          ? h('div', { className: 'cal-tg-empty-hint', role: 'status' },
            h('div', { className: 'cal-tg-empty-card' },
              h('span', { className: 'cal-tg-empty-title' }, '这一天没有日程'),
              h('span', { className: 'cal-tg-empty-sub' }, '双击空白时间可新建日程')))
          : null)));
}
