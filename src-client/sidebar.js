// Left rail: compact create actions, a small month picker with event dots, a
// collapsible calendar checklist and an upcoming list. It keeps its own month
// cursor so browsing the mini month does not jump the main view.

function CalendarSidebar(props) {
  const {
    connection, cursorKey, selectedKey, todayKey, weekStart, timeFormat, revision,
    upcoming, upcomingLoading, storageError, onNew, onSelectDate, onOpenOccurrence,
    calendars, defaultCalendarId, calendarBusyId, onToggleCalendar, onAddCalendar, onEditCalendar, onSetDefaultCalendar,
  } = props;
  const [miniCursor, setMiniCursor] = React.useState(cursorKey);
  const [miniCounts, setMiniCounts] = React.useState(new Map());
  const [calendarsOpen, setCalendarsOpen] = React.useState(false);
  const calendarList = Array.isArray(calendars) ? calendars : [];
  const visibleIds = calVisibleCalendarIds(calendarList);
  const visibilityKey = calendarList.map((calendar) => `${calendar.id}:${calendar.visible === false ? '0' : '1'}`).join('|');

  React.useEffect(() => {
    setMiniCursor((prev) => (String(prev).slice(0, 7) === String(cursorKey).slice(0, 7) ? prev : cursorKey));
  }, [cursorKey]);

  const grid = calMonthGridKeys(miniCursor, weekStart);
  const gridStartKey = grid[0];
  const gridEndKey = calAddDaysKey(grid[41], 1);
  const gridStartMs = calDayStartMs(gridStartKey);
  const gridEndMs = calDayStartMs(gridEndKey);

  React.useEffect(() => {
    let cancelled = false;
    calRpcCall(connection, 'occurrences.list', { startMs: gridStartMs, endMs: gridEndMs }).then((value) => {
      if (cancelled) return;
      const counts = new Map();
      for (const occ of value.occurrences || []) {
        if (!visibleIds.has(occ.calendarId)) continue;
        const first = occ.allDay ? occ.startStamp.slice(0, 10) : calKeyFromMs(occ.startMs);
        const last = occ.allDay ? calAddDaysKey(occ.endStamp.slice(0, 10), -1) : calKeyFromMs(Math.max(occ.startMs, occ.endMs - 1));
        for (const key of calIncludedDatesInRange(first, calAddDaysKey(last, 1), gridStartKey, gridEndKey)) {
          counts.set(key, (counts.get(key) || 0) + 1);
        }
      }
      setMiniCounts(counts);
    }).catch(() => { if (!cancelled) setMiniCounts(new Map()); });
    return () => { cancelled = true; };
  }, [connection, miniCursor, weekStart, gridStartMs, gridEndMs, revision, visibilityKey]);

  const mini = calParseDateKey(miniCursor);
  const weekDays = Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7);
  const upcomingList = upcoming || [];

  const moveMini = (delta) => setMiniCursor((prev) => calAddMonthsKey(prev, delta));

  return h('aside', { className: 'cal-sidebar', 'aria-label': '日历侧栏' },
    h('div', { className: 'cal-side-primary' },
      h('div', { className: 'cal-side-actions' },
        h('button', { type: 'button', className: 'cal-new-btn', title: '新建日程（Ctrl/⌘ + Enter 保存）', onClick: onNew },
          h(CalIcon, { name: 'plus', size: 16 }),
          h('span', null, '新建日程')),
        h('button', {
          type: 'button', className: 'cal-new-cal-btn', title: '新建日历', 'aria-label': '新建日历',
          onClick: () => { if (onAddCalendar) onAddCalendar(); },
        },
          h(CalIcon, { name: 'calendarPlus', size: 16 }),
          h('span', null, '新建日历')))),

    h('section', { className: 'cal-mini', 'aria-label': '迷你月历' },
      h('div', { className: 'cal-mini-head' },
        h('span', { className: 'cal-mini-title' }, calMonthLabel(miniCursor)),
        h('div', { className: 'cal-mini-nav' },
          h('button', { type: 'button', className: 'cal-icon-btn cal-mini-nav-btn', 'aria-label': '上个月', title: '上个月', onClick: () => moveMini(-1) }, h(CalIcon, { name: 'chevronLeft', size: 17 })),
          h('button', { type: 'button', className: 'cal-icon-btn cal-mini-nav-btn', 'aria-label': '下个月', title: '下个月', onClick: () => moveMini(1) }, h(CalIcon, { name: 'chevronRight', size: 17 })))),
      h('div', { className: 'cal-mini-dow', 'aria-hidden': 'true' }, ...weekDays.map((day) => h('span', { key: day, className: day === 0 || day === 6 ? 'is-weekend' : '' }, CAL_WEEKDAYS[day]))),
      h('div', { className: 'cal-mini-grid', role: 'grid', 'aria-label': `${calMonthLabel(miniCursor)} 迷你月历` },
        ...grid.map((key) => {
          const p = calParseDateKey(key);
          const outside = p.m !== mini.m || p.y !== mini.y;
          const isToday = key === todayKey;
          const isSelected = key === selectedKey;
          const count = miniCounts.get(key) || 0;
          return h('button', {
            key, type: 'button', role: 'gridcell', 'aria-selected': isSelected, 'aria-pressed': isSelected,
            className: `cal-mini-day${outside ? ' is-outside' : ''}${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}${count ? ' has-events' : ''}`,
            'aria-label': `${calDayTitle(key)}${count ? `，${count} 个日程` : ''}`,
            title: count ? `${calDayTitle(key)} · ${count} 个日程` : calDayTitle(key),
            onClick: () => onSelectDate(key),
          }, h('span', { className: 'cal-mini-daynum' }, p.d), count ? h('span', { className: 'cal-mini-dot', 'aria-hidden': 'true' }) : null);
        }))),

    h('section', { className: 'cal-calendars', 'aria-label': '我的日历' },
      h('button', {
        type: 'button',
        className: 'cal-calendars-toggle',
        'aria-expanded': calendarsOpen,
        'aria-controls': 'cal-calendars-dropdown',
        title: calendarsOpen ? '收起我的日历' : '展开我的日历',
        onClick: () => setCalendarsOpen((open) => !open),
      },
        h('span', { className: 'cal-side-heading' }, '我的日历'),
        h('span', {
          className: `cal-calendars-count${visibleIds.size < calendarList.length ? ' is-filtered' : ''}`,
          title: `已显示 ${visibleIds.size} 个，共 ${calendarList.length} 个日历`,
        }, `${visibleIds.size}/${calendarList.length}`),
        h('span', { className: 'cal-calendars-chevron', 'aria-hidden': 'true' }, h(CalIcon, { name: 'chevronDown', size: 16 }))),
      calendarsOpen
        ? h('div', { id: 'cal-calendars-dropdown', className: 'cal-cal-dropdown' },
          h('div', { className: 'cal-cal-list', role: 'group', 'aria-label': '选择和显示日历' },
            ...calendarList.map((calendar) => {
              const visible = calendar.visible !== false;
              const isDefault = calendar.id === defaultCalendarId || calendar.id === 'primary' && !defaultCalendarId;
              const busy = calendarBusyId === calendar.id;
              return h('div', {
                key: calendar.id, 'data-calendar-id': calendar.id,
                className: `cal-cal-row${visible ? '' : ' is-hidden'}${isDefault ? ' is-default' : ''}${busy ? ' is-busy' : ''}`,
              },
                h('label', { className: 'cal-cal-vis', title: visible ? '隐藏此日历（日程保留）' : '显示此日历' },
                  h('input', {
                    type: 'checkbox', checked: visible, disabled: busy || !onToggleCalendar,
                    'aria-label': `${visible ? '隐藏' : '显示'}日历：${calendar.name}`,
                    onChange: () => { if (onToggleCalendar) onToggleCalendar(calendar); },
                  })),
                h('button', {
                  type: 'button', className: 'cal-cal-main', disabled: busy,
                  title: `编辑日历：${calendar.name}`, 'aria-label': `编辑日历：${calendar.name}`,
                  onClick: () => { if (onEditCalendar) onEditCalendar(calendar); },
                },
                  h('span', { className: `cal-cal-dot cal-c-${calendar.color || 'blue'}`, 'aria-hidden': 'true' }),
                  h('span', { className: 'cal-cal-name' }, calendar.name)),
                isDefault
                  ? h('span', { className: 'cal-cal-star is-default', title: '默认日历', 'aria-label': '默认日历' }, h(CalIcon, { name: 'star', size: 15 }))
                  : h('button', {
                    type: 'button', className: 'cal-icon-btn cal-cal-star', title: '设为默认日历',
                    'aria-label': `设为默认日历：${calendar.name}`, disabled: busy,
                    onClick: () => { if (onSetDefaultCalendar) onSetDefaultCalendar(calendar); },
                  }, h(CalIcon, { name: 'star', size: 15 })));
            })),
          h('p', { className: 'cal-cal-hint' }, '勾选要显示的日历；点击名称可编辑或删除。'))
        : null),

    h('section', { className: 'cal-upcoming', 'aria-label': '即将到来' },
      h('div', { className: 'cal-upcoming-head' },
        h('h3', { className: 'cal-side-heading' }, '即将到来'),
        upcomingLoading ? h('span', { className: 'cal-upcoming-loading' }, '更新中…') : null),
      upcomingLoading && upcomingList.length === 0
        ? h('div', { className: 'cal-upcoming-empty' }, h(CalSpinner, { label: '加载中', small: true }))
        : upcomingList.length === 0
          ? h('div', { className: 'cal-upcoming-empty' }, '未来 60 天没有日程')
          : h('div', { className: 'cal-upcoming-list' },
            ...upcomingList.map((occ) => h('button', {
              key: occ.occurrenceId, type: 'button', className: `cal-upcoming-item cal-c-${occ.color || 'blue'}`,
              title: calOccurrenceTooltip(occ, timeFormat),
              onClick: () => onOpenOccurrence(occ),
            },
              h('span', { className: 'cal-upcoming-mark', 'aria-hidden': 'true' }),
              h('span', { className: 'cal-upcoming-main' },
                h('span', { className: 'cal-upcoming-title' }, occ.title),
                h('span', { className: 'cal-upcoming-when' }, calWhenLabel(occ, timeFormat, todayKey)))))),
      upcomingList.length > 0 ? h('p', { className: 'cal-upcoming-hint' }, `显示今天起 60 天内的前 ${upcomingList.length} 项`) : null),

    // External providers live in Settings only. The normal-state storage
    // badge and reminder hint are intentionally omitted; only surface the
    // footer when the local store is actually failing.
    storageError ? h('div', { className: 'cal-side-foot' },
      h('div', { className: 'cal-side-save is-error', role: 'status' },
        h(CalIcon, { name: 'alert', size: 14 }),
        h('span', null, '存储异常，更改可能无法保存'))) : null);
}
