// Schedule view: a chronological list of the next 30 days' occurrences grouped
// by day. Unlike the month grid it stays readable when many events are packed
// into the same day.

function AgendaView(props) {
  const { fromKey, toKey, occurrences, timeFormat, todayKey, onOpenOccurrence, onCreateAt, onOpenDay } = props;
  const groups = new Map();
  for (const occ of occurrences || []) {
    if (!occ) continue;
    const key = occ.allDay ? occ.startStamp.slice(0, 10) : calKeyFromMs(occ.startMs);
    if (key < fromKey || key >= toKey) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(occ);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      if (a.startMs !== b.startMs) return a.startMs - b.startMs;
      return String(a.title).localeCompare(String(b.title));
    });
  }
  const days = Array.from(groups.keys()).sort();
  const total = days.reduce((sum, key) => sum + groups.get(key).length, 0);
  if (days.length === 0) {
    return h('div', { className: 'cal-agenda-wrap' },
      h(CalEmpty, { icon: 'calendar', title: '这段时间没有日程', text: '点击左侧“新建日程”，开始安排接下来的事项。' }));
  }
  return h('div', { className: 'cal-agenda-wrap' },
    h('div', { className: 'cal-agenda' },
      h('div', { className: 'cal-agenda-summary' },
        h(CalIcon, { name: 'list', size: 15 }),
        h('span', null, `共 ${total} 个日程，分布在 ${days.length} 天`),
        h('span', { className: 'cal-agenda-summary-hint' }, '按开始时间排列')),
      ...days.map((key) => {
        const p = calParseDateKey(key);
        const isToday = key === todayKey;
        const list = groups.get(key);
        return h('section', { key, className: `cal-agenda-day${isToday ? ' is-today' : ''}`, 'aria-label': calDayTitle(key) },
          h('div', { className: 'cal-agenda-day-head' },
            h('button', {
              type: 'button', className: 'cal-agenda-date', title: '打开日视图', onClick: () => onOpenDay(key),
            },
              h('span', { className: 'cal-agenda-dow' }, calRelativeDay(key, todayKey) || `周${CAL_WEEKDAYS[calWeekdayOf(key)]}`),
              h('span', { className: 'cal-agenda-num' }, p.d),
              h('span', { className: 'cal-agenda-month' }, `${p.m}月`)),
            h('span', { className: 'cal-agenda-count' }, `${list.length} 个日程`),
            h('button', {
              type: 'button', className: 'cal-icon-btn cal-agenda-add', title: `在 ${calShortDate(key)} 新建日程`,
              'aria-label': `在 ${calShortDate(key)} 新建日程`, onClick: () => onCreateAt(key),
            }, h(CalIcon, { name: 'plus', size: 17 }))),
          h('div', { className: 'cal-agenda-list' },
            ...list.map((occ) => h('button', {
              key: occ.occurrenceId, type: 'button', className: `cal-agenda-item cal-c-${occ.color || 'blue'}`,
              title: `${calOccurrenceTooltip(occ, timeFormat)}\n点击编辑`,
              onClick: () => onOpenOccurrence(occ),
            },
              h('span', { className: 'cal-agenda-mark', 'aria-hidden': 'true' }),
              h('span', { className: 'cal-agenda-time' }, occ.allDay ? '全天' : `${calClock(occ.startMs, timeFormat)} – ${calClock(occ.endMs, timeFormat)}`),
              h('span', { className: 'cal-agenda-main' },
                h('span', { className: 'cal-agenda-title-row' },
                  h('span', { className: 'cal-agenda-title' }, occ.title || '（无标题）'),
                  occ.recurrence ? h(CalIcon, { name: 'repeat', size: 12, className: 'cal-agenda-repeat' }) : null),
                occ.location ? h('span', { className: 'cal-agenda-loc' }, h(CalIcon, { name: 'mapPin', size: 12 }), h('span', null, occ.location)) : null),
              h(CalIcon, { name: 'chevronRight', size: 16, className: 'cal-agenda-chevron' }))),
          ));
      })));
}
