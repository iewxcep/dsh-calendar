// Month view: a six-week Google-style grid where each day shows a short list
// of chips and an overflow link into the day view.

function MonthView(props) {
  const {
    cursorKey, selectedKey, todayKey, byDay, weekStart, timeFormat,
    onSelectDay, onOpenDay, onOpenOccurrence, onMoveOccurrence, onCreateAt,
  } = props;
  const grid = calMonthGridKeys(cursorKey, weekStart);
  const cursor = calParseDateKey(cursorKey);
  const weekdays = Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7);
  const occurrenceMap = new Map();
  for (const list of byDay.values()) for (const occ of list) occurrenceMap.set(occ.occurrenceId, occ);
  const dropType = 'application/x-dsh-calendar-occ';
  const [dropKey, setDropKey] = React.useState('');

  return h('div', { className: 'cal-month-wrap' },
    h('div', { className: 'cal-month', role: 'grid', 'aria-label': `${calMonthLabel(cursorKey)} 月视图` },
      h('div', { className: 'cal-month-head', role: 'row' },
        ...weekdays.map((day) => h('div', { key: day, className: 'cal-month-weekday' + (day === 0 || day === 6 ? ' is-weekend' : ''), role: 'columnheader' }, `周${CAL_WEEKDAYS[day]}`))),
      h('div', { className: 'cal-month-grid' },
        ...grid.map((key) => {
          const p = calParseDateKey(key);
          const outside = p.m !== cursor.m || p.y !== cursor.y;
          const isToday = key === todayKey;
          const isSelected = key === selectedKey;
          const list = byDay.get(key) || [];
          const visibleCount = list.length > 3 ? 2 : list.length;
          const shown = list.slice(0, visibleCount);
          const hiddenCount = list.length - shown.length;
          return h('div', {
            key, role: 'gridcell', 'aria-selected': isSelected,
            className: `cal-month-cell${outside ? ' is-outside' : ''}${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}${dropKey === key ? ' is-drop-target' : ''}`,
            onClick: (event) => { if (!event.target.closest('button')) onSelectDay(key); },
            onDoubleClick: (event) => {
              if (!onCreateAt || event.target.closest('button')) return;
              event.preventDefault();
              onCreateAt(key);
            },
            title: onCreateAt ? '双击空白处新建日程' : undefined,
            onDragOver: (event) => {
              if (event.dataTransfer && Array.from(event.dataTransfer.types || []).includes(dropType)) {
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                if (dropKey !== key) setDropKey(key);
              }
            },
            onDragLeave: (event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setDropKey((prev) => (prev === key ? '' : prev));
            },
            onDrop: (event) => {
              setDropKey('');
              const id = event.dataTransfer ? event.dataTransfer.getData(dropType) : '';
              const occ = occurrenceMap.get(id);
              if (!occ || !onMoveOccurrence) return;
              event.preventDefault();
              const startDay = occ.allDay ? occ.startStamp.slice(0, 10) : calKeyFromMs(occ.startMs);
              if (calDiffDays(startDay, key) !== 0) onMoveOccurrence(occ, key);
            },
          },
            h('div', { className: 'cal-month-cell-head' },
              h('button', {
                type: 'button', className: `cal-daynum${isToday ? ' is-today' : ''}`,
                'aria-label': `${calDayTitle(key)}${isToday ? '，今天' : ''}${list.length ? `，${list.length} 个日程` : ''}，查看日视图`,
                title: '打开日视图', onClick: () => onOpenDay(key),
              }, h('span', null, p.d))),
            h('div', { className: 'cal-month-chips' },
              ...shown.map((occ, index) => h('button', {
                key: `${occ.occurrenceId}-${index}`, type: 'button',
                className: `cal-chip cal-c-${occ.color || 'blue'}`,
                title: `${calOccurrenceTooltip(occ, timeFormat)}\n拖动到其他日期可改期`,
                'aria-label': `${occ.title}，${calWhenLabel(occ, timeFormat, todayKey)}`,
                draggable: true,
                onDragStart: (event) => {
                  if (event.dataTransfer) {
                    event.dataTransfer.setData(dropType, occ.occurrenceId);
                    event.dataTransfer.effectAllowed = 'move';
                  }
                },
                onDragEnd: () => setDropKey(''),
                onClick: (event) => { event.stopPropagation(); onOpenOccurrence(occ); },
                onDoubleClick: (event) => event.stopPropagation(),
              },
                occ.allDay ? null : h('span', { className: 'cal-chip-time' }, calCompactClock(occ.startMs, timeFormat)),
                h('span', { className: 'cal-chip-title' }, occ.title))),
              hiddenCount > 0 ? h('button', {
                type: 'button', className: 'cal-more',
                'aria-label': `查看 ${calShortDate(key)} 的全部 ${list.length} 个日程`,
                onClick: (event) => { event.stopPropagation(); onOpenDay(key); },
              }, hiddenCount === 1 ? '还有 1 项' : `还有 ${hiddenCount} 项`) : null),
          );
        }))));
}
