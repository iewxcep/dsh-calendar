// Main calendar application: data loading, navigation, view switching, editor
// orchestration, import/export and dialogs. Rendering is plain React.createElement
// so the browser bundle needs no JSX transform at runtime.

const CAL_VIEW_LABELS = { month: '月', week: '周', day: '日', agenda: '议程' };
const CAL_VIEW_ICONS = { month: 'grid', week: 'columns', day: 'clock', agenda: 'list' };
const CAL_VIEW_NAMES = { month: '月视图', week: '周视图', day: '日视图', agenda: '议程视图' };
const CAL_DEFAULT_SETTINGS = { defaultReminders: [10], defaultDuration: 60, weekStart: 1, timeFormat: '24h' };

function calReadPref(key, fallback) {
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? fallback : value;
  } catch { return fallback; }
}
function calWritePref(key, value) {
  try { window.localStorage.setItem(key, value); } catch { /* private mode etc. */ }
}

function CalendarSearchResults(props) {
  const { query, events, timeFormat, todayKey, onOpenEvent } = props;
  const normalized = String(query || '').trim().toLowerCase();
  const tokens = normalized.split(/\s+/).filter(Boolean);
  const results = [];
  if (tokens.length) {
    for (const event of events || []) {
      const haystack = `${event.title || ''}\n${event.location || ''}\n${event.description || ''}`.toLowerCase();
      if (tokens.every((token) => haystack.includes(token))) results.push(event);
    }
  }
  results.sort((a, b) => String(a.start).localeCompare(String(b.start)) || String(a.title).localeCompare(String(b.title)));
  const shown = results.slice(0, 200);
  return h('section', { className: 'cal-search-results', 'aria-label': '搜索结果' },
    h('div', { className: 'cal-search-results-head' },
      h('div', null,
        h('p', { className: 'cal-search-eyebrow' }, '搜索全部日程'),
        h('h2', { className: 'cal-search-results-title' }, `“${String(query).trim()}” 的搜索结果`),
        h('p', { className: 'cal-search-results-sub' }, results.length
          ? `找到 ${results.length} 条匹配日程，按开始时间排序${results.length > shown.length ? `，仅显示前 ${shown.length} 条` : ''}。`
          : '没有找到匹配的日程。可以尝试更短的关键词，或检查拼写。')),
      h('div', { className: 'cal-search-results-tip' }, h(CalIcon, { name: 'info', size: 14 }), h('span', null, '多个关键词用空格分隔，同时匹配标题、地点和说明'))),
    results.length === 0
      ? h(CalEmpty, { icon: 'search', title: '没有匹配的日程', text: '这是一个本地日历，搜索不会访问网络。' })
      : h('div', { className: 'cal-search-list' },
        ...shown.map((event) => {
          const occ = calOccurrenceFromEvent(event);
          const when = calWhenLabel(occ, timeFormat, todayKey);
          const recurrenceText = event.recurrence ? calFormatRecurrence(event.recurrence) : (event.parentId ? '重复系列的单次调整' : '');
          const snippet = String(event.description || '').replace(/\s+/g, ' ').trim();
          return h('button', {
            key: event.id, type: 'button', className: `cal-search-item cal-c-${event.color || 'blue'}`,
            onClick: () => onOpenEvent(event), title: `编辑日程：${event.title}`,
          },
            h('span', { className: 'cal-search-item-mark', 'aria-hidden': 'true' }),
            h('span', { className: 'cal-search-item-main' },
              h('span', { className: 'cal-search-item-title' }, event.title || '（无标题）'),
              h('span', { className: 'cal-search-meta' },
                h('span', { className: 'cal-search-meta-item' }, h(CalIcon, { name: 'clock', size: 13 }), h('span', null, when)),
                recurrenceText ? h('span', { className: 'cal-search-meta-item' }, h(CalIcon, { name: 'repeat', size: 13 }), h('span', null, recurrenceText)) : null,
                event.location ? h('span', { className: 'cal-search-meta-item' }, h(CalIcon, { name: 'mapPin', size: 13 }), h('span', null, event.location)) : null),
              snippet ? h('span', { className: 'cal-search-snippet' }, snippet.length > 180 ? `${snippet.slice(0, 180)}…` : snippet) : null),
            h('span', { className: 'cal-search-open', 'aria-hidden': 'true' }, h(CalIcon, { name: 'arrowRight', size: 16 })));
        })));
}

function CalendarApp(props) {
  const connection = props.connection;
  const [snapshot, setSnapshot] = React.useState(null);
  const [snapshotError, setSnapshotError] = React.useState('');
  const [loadWarning, setLoadWarning] = React.useState('');
  const [revision, setRevision] = React.useState(0);
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const [view, setView] = React.useState(() => {
    const saved = calReadPref('dsh-calendar:view', 'month');
    return ['month', 'week', 'day', 'agenda'].includes(saved) ? saved : 'month';
  });
  const [cursorKey, setCursorKey] = React.useState(() => calKeyFromMs(Date.now()));
  const [selectedKey, setSelectedKey] = React.useState(() => calKeyFromMs(Date.now()));
  const [searchQuery, setSearchQuery] = React.useState('');
  const [occurrences, setOccurrences] = React.useState([]);
  const [occLoading, setOccLoading] = React.useState(true);
  const [occError, setOccError] = React.useState('');
  const [occNonce, setOccNonce] = React.useState(0);
  const [upcoming, setUpcoming] = React.useState([]);
  const [upcomingLoading, setUpcomingLoading] = React.useState(true);
  const [editor, setEditor] = React.useState(null);
  const [editorBusy, setEditorBusy] = React.useState(false);
  const [editorError, setEditorError] = React.useState('');
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [settingsBusy, setSettingsBusy] = React.useState(false);
  const [settingsError, setSettingsError] = React.useState('');
  const [importResult, setImportResult] = React.useState(null);
  const [toast, setToast] = React.useState(null);
  const [calendarDialog, setCalendarDialog] = React.useState(null);
  const [calendarBusy, setCalendarBusy] = React.useState(false);
  const [calendarError, setCalendarError] = React.useState('');
  const [calendarBusyId, setCalendarBusyId] = React.useState('');
  const [conflict, setConflict] = React.useState(null);

  const mountedRef = React.useRef(true);
  const snapshotSigRef = React.useRef('');
  const snapshotSeqRef = React.useRef(0);
  const occRangeRef = React.useRef('');
  const toastSeqRef = React.useRef(0);
  const fileInputRef = React.useRef(null);
  const moveBusyRef = React.useRef(false);

  const settings = snapshot && snapshot.settings ? snapshot.settings : CAL_DEFAULT_SETTINGS;
  const timeFormat = settings.timeFormat === '12h' ? '12h' : '24h';
  const weekStart = settings.weekStart === 0 ? 0 : 1;
  const todayKey = calKeyFromMs(nowMs);
  const events = snapshot && Array.isArray(snapshot.events) ? snapshot.events : [];
  const calendars = snapshot && Array.isArray(snapshot.calendars) ? snapshot.calendars : [];
  const defaultCalendarId = calDefaultCalendarId(calendars, settings);
  const visibleCalendarIds = calVisibleCalendarIds(calendars);
  const visibleEvents = events.filter((event) => visibleCalendarIds.has(event.calendarId));
  const allCalendarsHidden = calendars.length > 0 && visibleCalendarIds.size === 0;
  const showSearch = searchQuery.trim().length > 0;

  function showToast(type, message, sticky = false) {
    toastSeqRef.current += 1;
    setToast({ id: toastSeqRef.current, type, message, sticky });
  }

  async function refreshSnapshot() {
    const seq = ++snapshotSeqRef.current;
    try {
      const value = await calRpcCall(connection, 'snapshot', {});
      if (seq !== snapshotSeqRef.current || !mountedRef.current) return;
      const snap = value.snapshot;
      setSnapshot(snap);
      setLoadWarning(value.warning || '');
      setSnapshotError('');
      const sig = JSON.stringify({ events: snap.events, settings: snap.settings, calendars: snap.calendars });
      if (sig !== snapshotSigRef.current) {
        snapshotSigRef.current = sig;
        setRevision((r) => r + 1);
      }
    } catch (error) {
      if (seq !== snapshotSeqRef.current || !mountedRef.current) return;
      setSnapshotError(calErrorText(error));
    }
  }

  React.useEffect(() => {
    mountedRef.current = true;
    refreshSnapshot();
    const timer = window.setInterval(() => { refreshSnapshot(); }, 20000);
    const onFocus = () => { setNowMs(Date.now()); refreshSnapshot(); };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') { setNowMs(Date.now()); refreshSnapshot(); }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      mountedRef.current = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [connection]);

  React.useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  let mainFromKey = cursorKey;
  let mainToKey = calAddDaysKey(cursorKey, 1);
  if (view === 'month') {
    const grid = calMonthGridKeys(cursorKey, weekStart);
    mainFromKey = grid[0];
    mainToKey = calAddDaysKey(grid[41], 1);
  } else if (view === 'week') {
    mainFromKey = calStartOfWeekKey(cursorKey, weekStart);
    mainToKey = calAddDaysKey(mainFromKey, 7);
  } else if (view === 'agenda') {
    mainFromKey = cursorKey;
    mainToKey = calAddDaysKey(cursorKey, 30);
  }
  const mainFromMs = calDayStartMs(mainFromKey);
  const mainToMs = calDayStartMs(mainToKey);

  React.useEffect(() => {
    if (!snapshot) return undefined;
    let cancelled = false;
    const rangeId = `${view}|${cursorKey}|${weekStart}`;
    const rangeChanged = occRangeRef.current !== rangeId;
    occRangeRef.current = rangeId;
    setOccError('');
    if (rangeChanged) { setOccurrences([]); setOccLoading(true); }
    calRpcCall(connection, 'occurrences.list', { startMs: mainFromMs, endMs: mainToMs }).then((value) => {
      if (cancelled) return;
      const list = Array.isArray(value.occurrences) ? value.occurrences : [];
      setOccurrences(list.filter((occ) => visibleCalendarIds.has(occ.calendarId)));
      setOccLoading(false);
    }).catch((error) => {
      if (cancelled) return;
      setOccError(calErrorText(error));
      setOccLoading(false);
    });
    return () => { cancelled = true; };
  }, [connection, revision, view, cursorKey, weekStart, occNonce]);

  React.useEffect(() => {
    if (!snapshot) return undefined;
    let cancelled = false;
    const startMs = calDayStartMs(todayKey);
    const endMs = calDayStartMs(calAddDaysKey(todayKey, 60));
    setUpcomingLoading(true);
    calRpcCall(connection, 'occurrences.list', { startMs, endMs }).then((value) => {
      if (cancelled) return;
      const now = Date.now();
      const list = (value.occurrences || []).filter((occ) => occ.endMs > now - 1000 && visibleCalendarIds.has(occ.calendarId)).sort((a, b) => a.startMs - b.startMs);
      setUpcoming(list.slice(0, 8));
      setUpcomingLoading(false);
    }).catch(() => { if (!cancelled) setUpcomingLoading(false); });
    return () => { cancelled = true; };
  }, [connection, revision, todayKey]);

  const rangeTitle = view === 'month'
    ? calMonthLabel(cursorKey)
    : view === 'week'
      ? calWeekTitle(calStartOfWeekKey(cursorKey, weekStart))
      : view === 'agenda'
        ? `${calShortDate(mainFromKey)} – ${calShortDate(calAddDaysKey(mainToKey, -1))}`
        : calDayTitle(cursorKey);
  const navUnit = view === 'month' ? '个月' : view === 'week' ? '周' : view === 'agenda' ? '30 天' : '天';

  function changeView(nextView) {
    if (!['month', 'week', 'day', 'agenda'].includes(nextView)) return;
    let nextCursor = cursorKey;
    if (nextView === 'day' && view === 'week') {
      // Week -> day keeps the focused date, but if that day is empty while
      // this week has events, land on the nearest day that actually has
      // content instead of showing an apparently blank day with only the
      // current-time marker.
      const overlapsDay = (key) => {
        const startMs = calDayStartMs(key);
        const endMs = calDayStartMs(calAddDaysKey(key, 1));
        return occurrences.some((occ) => occ && occ.startMs < endMs && occ.endMs > startMs);
      };
      if (!overlapsDay(cursorKey)) {
        const firstDay = calStartOfWeekKey(cursorKey, weekStart);
        const weekDays = Array.from({ length: 7 }, (_, i) => calAddDaysKey(firstDay, i));
        const eventDays = weekDays.filter(overlapsDay);
        const nextEventDay = eventDays.find((key) => calDiffDays(cursorKey, key) > 0);
        const previousEventDay = eventDays.slice().reverse().find((key) => calDiffDays(cursorKey, key) < 0);
        const target = nextEventDay || previousEventDay;
        if (target) nextCursor = target;
      }
    }
    setView(nextView);
    if (nextCursor !== cursorKey) {
      setCursorKey(nextCursor);
      setSelectedKey(nextCursor);
    }
    calWritePref('dsh-calendar:view', nextView);
    setSearchQuery('');
  }

  function navigate(delta) {
    let next;
    if (view === 'month') next = calAddMonthsKey(cursorKey, delta);
    else next = calAddDaysKey(cursorKey, view === 'week' ? 7 * delta : view === 'agenda' ? 30 * delta : delta);
    setCursorKey(next);
    setSelectedKey(next);
    setSearchQuery('');
  }

  function goToday() {
    const now = Date.now();
    const key = calKeyFromMs(now);
    setNowMs(now);
    setCursorKey(key);
    setSelectedKey(key);
    setSearchQuery('');
  }

  function selectDateFromMini(key) {
    setCursorKey(key);
    setSelectedKey(key);
    setSearchQuery('');
  }

  function openDay(key) {
    setCursorKey(key);
    setSelectedKey(key);
    setView('day');
    calWritePref('dsh-calendar:view', 'day');
    setSearchQuery('');
  }

  function openEditor(next) {
    setEditorError('');
    setEditorBusy(false);
    setConflict(null);
    setEditor(next);
  }

  function closeEditor() {
    if (editorBusy) return;
    setEditor(null);
    setEditorError('');
    setConflict(null);
  }

  function defaultStartMinutes(dayKey) {
    if (dayKey === todayKey) {
      const now = new Date();
      let minutes = Math.ceil((now.getHours() * 60 + now.getMinutes()) / 30) * 30;
      if (minutes > 23 * 60 + 30) minutes = 23 * 60 + 30;
      return minutes;
    }
    return 9 * 60;
  }

  function openCreate(dayKey, minutes) {
    const key = calIsDateKey(dayKey) ? dayKey : (selectedKey || todayKey);
    const startMinutes = Number.isFinite(minutes) ? Math.max(0, Math.min(23 * 60 + 30, Math.round(minutes / 30) * 30)) : defaultStartMinutes(key);
    const p = calParseDateKey(key);
    const startDate = new Date(p.y, p.m - 1, p.d, Math.floor(startMinutes / 60), startMinutes % 60, 0, 0);
    const duration = Number(settings.defaultDuration) || 60;
    const endDate = new Date(startDate.getTime() + duration * 60000);
    const defaultCalendar = calFindCalendar(calendars, defaultCalendarId) || calendars[0] || null;
    const initialForm = {
      title: '', start: calLocalInputFromDate(startDate), end: calLocalInputFromDate(endDate),
      allDay: false, location: '', description: '', color: defaultCalendar ? defaultCalendar.color : 'blue',
      calendarId: defaultCalendar ? defaultCalendar.id : '',
      reminders: Array.isArray(settings.defaultReminders) ? settings.defaultReminders.slice() : [],
      recurrence: null,
    };
    openEditor({ key: calUid('ed'), mode: 'create', initialForm, occurrence: null, master: null });
  }

  function openOccurrence(occ) {
    if (!occ) return;
    const master = events.find((event) => event.id === occ.eventId) || events.find((event) => event.id === occ.id) || occ;
    const occurrence = { ...occ };
    const initialForm = calToForm(occurrence, timeFormat);
    openEditor({ key: calUid('ed'), mode: 'edit', initialForm, occurrence, master });
  }

  function handleDuplicate(duplicatedForm) {
    // EventEditor has already advanced the dates with calDuplicateForm().
    // Open a fresh create-mode editor from that copy without shifting again.
    openEditor({ key: calUid('ed'), mode: 'create', initialForm: duplicatedForm, occurrence: null, master: null });
    showToast('info', '已为下一天同一时间预填副本，确认后点击「创建日程」');
  }

  function openEventFromSearch(event) {
    if (!event) return;
    const occurrence = calOccurrenceFromEvent(event);
    const initialForm = calToForm(occurrence, timeFormat);
    openEditor({ key: calUid('ed'), mode: 'edit', initialForm, occurrence, master: event });
  }

  function openReminder(reminder) {
    if (!reminder) return;
    if (!snapshot) { calPendingOpenReminder = reminder; return; }
    calPendingOpenReminder = null;
    const master = events.find((event) => event.id === reminder.eventId);
    if (!master) {
      showToast('error', '这条提醒对应的日程可能已被删除或修改，请刷新后重试。');
      refreshSnapshot();
      return;
    }
    const occurrence = {
      ...master, eventId: master.id, occurrenceId: reminder.occurrenceId,
      startStamp: reminder.startStamp, endStamp: reminder.endStamp,
      startMs: reminder.startMs, endMs: reminder.endMs,
    };
    openOccurrence(occurrence);
  }

  React.useEffect(() => {
    if (!snapshot) return;
    const pending = calConsumePendingReminder();
    if (pending) openReminder(pending);
  }, [snapshot]);

  React.useEffect(() => {
    const onOpen = (event) => {
      const reminder = event && event.detail && event.detail.reminder;
      if (reminder) openReminder(reminder);
    };
    window.addEventListener('dsh-calendar:open', onOpen);
    return () => window.removeEventListener('dsh-calendar:open', onOpen);
  }, [snapshot, timeFormat]);

  function findConflicts(patch, scopeChosen) {
    if (!editor) return Promise.resolve([]);
    const occ = editor.occurrence;
    if (editor.mode === 'edit' && scopeChosen === 'all' && occ && occ.recurrence) return Promise.resolve([]);
    let startMs;
    let endMs;
    if (patch.allDay) {
      startMs = calDayStartMs(patch.start);
      endMs = calDayStartMs(patch.end);
    } else {
      startMs = calMsFromLocalInput(patch.start);
      endMs = calMsFromLocalInput(patch.end);
    }
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return Promise.resolve([]);
    const skipId = editor.mode === 'edit' && occ ? occ.occurrenceId : null;
    return calRpcCall(connection, 'occurrences.list', {
      startMs: startMs - 24 * 60 * 60 * 1000,
      endMs: endMs + 24 * 60 * 60 * 1000,
    }).then((value) => {
      const list = Array.isArray(value.occurrences) ? value.occurrences : [];
      return list
        .filter((item) => item.occurrenceId !== skipId && item.startMs < endMs && item.endMs > startMs)
        .slice(0, 5);
    });
  }

  async function handleEditorSave(patch, scopeChosen, options) {
    if (!editor || editorBusy) return;
    const skipConflict = Boolean(options && options.skipConflict);
    setEditorBusy(true);
    setEditorError('');
    try {
      if (!skipConflict) {
        const conflicts = await findConflicts(patch, scopeChosen);
        if (mountedRef.current && conflicts.length > 0) {
          setConflict({ patch, scope: scopeChosen, conflicts });
          return;
        }
      }
      let result = null;
      let successMessage = '已保存更改';
      if (editor.mode === 'create') {
        result = await calRpcCall(connection, 'event.create', patch);
        successMessage = `已创建「${patch.title}」`;
        setSearchQuery('');
      } else {
        const occ = editor.occurrence;
        const id = (occ && (occ.eventId || occ.id)) || (editor.master && editor.master.id);
        const args = { id, patch };
        if (scopeChosen === 'instance' && occ && occ.recurrence) {
          args.scope = 'instance';
          args.originalStart = occ.startStamp;
          successMessage = '已更新这一次日程';
        } else if (occ && occ.recurrence) {
          args.scope = 'all';
          successMessage = '已更新整个重复系列';
        }
        result = await calRpcCall(connection, 'event.update', args);
      }
      const startKey = String((result && result.event && result.event.start) || patch.start || '').slice(0, 10);
      if (calIsDateKey(startKey)) { setCursorKey(startKey); setSelectedKey(startKey); }
      setEditor(null);
      setConflict(null);
      showToast('success', successMessage);
      await refreshSnapshot();
    } catch (error) {
      if (mountedRef.current) setEditorError(calErrorText(error));
    } finally {
      if (mountedRef.current) setEditorBusy(false);
    }
  }

  async function handleEditorDelete(scopeChosen) {
    if (!editor || !editor.occurrence || editorBusy) return;
    setEditorBusy(true);
    setEditorError('');
    try {
      const occ = editor.occurrence;
      const args = { id: occ.eventId || occ.id };
      let successMessage = '已删除日程';
      if (scopeChosen === 'instance' && occ.recurrence) {
        args.scope = 'instance';
        args.originalStart = occ.startStamp;
        successMessage = '已删除这一次日程';
      } else if (occ.recurrence) {
        successMessage = '已删除整个重复系列';
      }
      await calRpcCall(connection, 'event.delete', args);
      setEditor(null);
      showToast('success', successMessage);
      await refreshSnapshot();
    } catch (error) {
      if (mountedRef.current) setEditorError(calErrorText(error));
    } finally {
      if (mountedRef.current) setEditorBusy(false);
    }
  }

  async function handleConflictConfirm() {
    if (!conflict || editorBusy) return;
    const pending = conflict;
    await handleEditorSave(pending.patch, pending.scope, { skipConflict: true });
    if (mountedRef.current) setConflict(null);
  }

  async function handleMoveOccurrence(occ, targetDay, dropMinutes) {
    if (!occ || !calIsDateKey(targetDay) || moveBusyRef.current) return;
    const base = calToForm(occ, timeFormat);
    if (!base) return;
    let nextForm;
    if (occ.allDay) {
      const delta = calDiffDays(base.start, targetDay);
      if (!delta) return;
      nextForm = { ...base, start: calAddDaysKey(base.start, delta), end: calAddDaysKey(base.end, delta), recurrence: null };
    } else {
      const minutes = Number.isFinite(dropMinutes) ? Math.max(0, Math.min(23 * 60 + 45, Math.round(dropMinutes / 15) * 15)) : null;
      let startMs;
      let endMs;
      if (minutes === null) {
        const delta = calDiffDays(calKeyFromMs(occ.startMs), targetDay);
        if (!delta) return;
        startMs = calMsFromLocalInput(base.start) + delta * 86400000;
        endMs = calMsFromLocalInput(base.end) + delta * 86400000;
      } else {
        const duration = occ.endMs - occ.startMs;
        startMs = calDayStartMs(targetDay) + minutes * 60000;
        endMs = startMs + duration;
      }
      nextForm = {
        ...base, allDay: false,
        start: calLocalInputFromMs(startMs).slice(0, 16),
        end: calLocalInputFromMs(endMs).slice(0, 16),
        recurrence: null,
      };
    }
    const patch = calFormPatch(nextForm);
    if (!patch) return;
    moveBusyRef.current = true;
    try {
      const args = { id: occ.eventId || occ.id, patch };
      if (occ.recurrence) {
        args.scope = 'instance';
        args.originalStart = occ.startStamp;
      }
      await calRpcCall(connection, 'event.update', args);
      showToast('success', occ.recurrence ? '已调整这一次日程的时间' : '已改期');
      await refreshSnapshot();
    } catch (error) {
      showToast('error', `改期失败：${calErrorText(error)}`, true);
    } finally {
      moveBusyRef.current = false;
    }
  }

  function openSettings() { setSettingsError(''); setSettingsOpen(true); }

  async function handleSaveSettings(patch) {
    if (settingsBusy) return;
    setSettingsBusy(true);
    setSettingsError('');
    try {
      await calRpcCall(connection, 'settings.save', patch);
      await refreshSnapshot();
      setSettingsOpen(false);
      showToast('success', '设置已保存');
    } catch (error) {
      if (mountedRef.current) setSettingsError(calErrorText(error));
    } finally {
      if (mountedRef.current) setSettingsBusy(false);
    }
  }

  async function handleExport() {
    try {
      const value = await calRpcCall(connection, 'ics.export', {});
      const blob = new Blob([value.content], { type: 'text/calendar;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = value.filename || 'dsh-calendar.ics';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }, 1500);
      showToast('success', value.count > 0 ? `已导出 ${value.count} 条日程` : '日历为空，已导出空白 .ics 文件');
    } catch (error) {
      showToast('error', `导出失败：${calErrorText(error)}`, true);
    }
  }

  async function handleImportFile(event) {
    const file = event.target && event.target.files && event.target.files[0];
    if (event.target) event.target.value = '';
    if (!file) return;
    if (file.size > 3_000_000) { showToast('error', 'ICS 文件不能超过 3 MB。', true); return; }
    let text;
    try { text = await file.text(); } catch { showToast('error', '无法读取所选文件。', true); return; }
    try {
      const value = await calRpcCall(connection, 'ics.import', { text });
      setImportResult({ ...value, filename: file.name });
      await refreshSnapshot();
    } catch (error) {
      showToast('error', calErrorText(error), true);
    }
  }

  function openCalendarCreate() {
    setCalendarError('');
    setCalendarBusy(false);
    setCalendarDialog({ key: calUid('cd'), mode: 'create', calendar: null });
  }

  function openCalendarEdit(calendar) {
    if (!calendar) return;
    setCalendarError('');
    setCalendarBusy(false);
    setCalendarDialog({ key: calUid('cd'), mode: 'edit', calendar });
  }

  function closeCalendarDialog() {
    if (calendarBusy) return;
    setCalendarDialog(null);
    setCalendarError('');
  }

  async function handleSaveCalendar(values) {
    if (!calendarDialog || calendarBusy) return;
    setCalendarBusy(true);
    setCalendarError('');
    try {
      if (calendarDialog.mode === 'create') {
        await calRpcCall(connection, 'calendar.create', values);
        showToast('success', `已创建日历「${values.name}」`);
      } else {
        await calRpcCall(connection, 'calendar.update', { id: calendarDialog.calendar.id, patch: values });
        showToast('success', '日历已更新');
      }
      setCalendarDialog(null);
      await refreshSnapshot();
    } catch (error) {
      if (mountedRef.current) setCalendarError(calErrorText(error));
    } finally {
      if (mountedRef.current) setCalendarBusy(false);
    }
  }

  async function handleDeleteCalendar() {
    if (!calendarDialog || !calendarDialog.calendar || calendarBusy) return;
    setCalendarBusy(true);
    setCalendarError('');
    try {
      const name = calendarDialog.calendar.name;
      await calRpcCall(connection, 'calendar.delete', { id: calendarDialog.calendar.id });
      setCalendarDialog(null);
      showToast('success', `已删除日历「${name}」`);
      await refreshSnapshot();
    } catch (error) {
      if (mountedRef.current) setCalendarError(calErrorText(error));
    } finally {
      if (mountedRef.current) setCalendarBusy(false);
    }
  }

  async function handleToggleCalendar(calendar) {
    if (!calendar || calendarBusyId) return;
    setCalendarBusyId(calendar.id);
    try {
      await calRpcCall(connection, 'calendar.update', { id: calendar.id, patch: { visible: calendar.visible === false } });
      await refreshSnapshot();
    } catch (error) {
      showToast('error', `无法切换日历显示：${calErrorText(error)}`, true);
    } finally {
      if (mountedRef.current) setCalendarBusyId('');
    }
  }

  async function handleSetDefaultCalendar(calendar) {
    if (!calendar || calendarBusyId || calendar.id === defaultCalendarId) return;
    setCalendarBusyId(calendar.id);
    try {
      await calRpcCall(connection, 'calendar.setDefault', { id: calendar.id });
      await refreshSnapshot();
      showToast('success', `已将「${calendar.name}」设为默认日历`);
    } catch (error) {
      showToast('error', `无法设置默认日历：${calErrorText(error)}`, true);
    } finally {
      if (mountedRef.current) setCalendarBusyId('');
    }
  }

  async function handleShowAllCalendars() {
    if (calendarBusyId) return;
    setCalendarBusyId('__all__');
    try {
      const hidden = calendars.filter((calendar) => calendar.visible === false);
      for (const calendar of hidden) {
        await calRpcCall(connection, 'calendar.update', { id: calendar.id, patch: { visible: true } });
      }
      await refreshSnapshot();
    } catch (error) {
      showToast('error', `无法显示日历：${calErrorText(error)}`, true);
    } finally {
      if (mountedRef.current) setCalendarBusyId('');
    }
  }

  if (!snapshot) {
    return h('div', { className: 'cal-root cal-root--plain' },
      h('div', { className: 'cal-center-state' },
        snapshotError
          ? h(CalEmpty, { icon: 'alert', title: '无法打开日历', text: snapshotError },
            h('button', { type: 'button', className: 'cal-btn cal-btn--primary', onClick: () => refreshSnapshot() }, '重试'))
          : h(CalSpinner, { label: '正在载入日历…' })),
      h(CalToast, { toast, onDismiss: () => setToast(null) }));
  }

  const topbar = h('header', { className: 'cal-topbar' },
    h('div', { className: 'cal-topbar-nav' },
      h('button', { type: 'button', className: 'cal-btn cal-btn--outline cal-today-btn', onClick: goToday, title: `${calDayTitle(todayKey)}，回到今天` }, '今天'),
      h('div', { className: 'cal-nav-group', role: 'group', 'aria-label': `切换${view === 'month' ? '月份' : view === 'week' ? '周' : view === 'agenda' ? '30 天' : '日期'}` },
        h('button', { type: 'button', className: 'cal-btn cal-btn--outline cal-nav-btn', 'aria-label': `上一${navUnit}`, title: `上一${navUnit}`, onClick: () => navigate(-1) }, h(CalIcon, { name: 'chevronLeft', size: 20 })),
        h('button', { type: 'button', className: 'cal-btn cal-btn--outline cal-nav-btn', 'aria-label': `下一${navUnit}`, title: `下一${navUnit}`, onClick: () => navigate(1) }, h(CalIcon, { name: 'chevronRight', size: 20 }))),
      h('h1', { className: 'cal-topbar-range' }, showSearch ? '搜索日程' : rangeTitle)),
    h('div', { className: 'cal-topbar-actions' },
      h('button', { type: 'button', className: 'cal-icon-btn cal-tool-btn', title: '导入 .ics 日历文件', 'aria-label': '导入 .ics 日历文件', onClick: () => { if (fileInputRef.current) fileInputRef.current.click(); } }, h(CalIcon, { name: 'upload', size: 18 })),
      h('button', { type: 'button', className: 'cal-icon-btn cal-tool-btn', title: '导出为 .ics', 'aria-label': '导出为 .ics', onClick: handleExport }, h(CalIcon, { name: 'download', size: 18 })),
      h('button', { type: 'button', className: 'cal-icon-btn cal-tool-btn', title: '日历设置', 'aria-label': '日历设置', onClick: openSettings }, h(CalIcon, { name: 'sliders', size: 18 }))),
    h('div', { className: 'cal-topbar-tools' },
      h('label', { className: `cal-searchbox${showSearch ? ' has-value' : ''}` },
        h(CalIcon, { name: 'search', size: 16 }),
        h('input', {
          type: 'text', className: 'cal-search-input', value: searchQuery, placeholder: '搜索日程', 'aria-label': '搜索日程',
          maxLength: 120, onChange: (event) => setSearchQuery(event.target.value),
          onKeyDown: (event) => { if (event.key === 'Escape') { event.preventDefault(); setSearchQuery(''); } },
        }),
        showSearch ? h('button', { type: 'button', className: 'cal-search-clear', 'aria-label': '清除搜索', title: '清除搜索', onClick: () => setSearchQuery('') }, h(CalIcon, { name: 'x', size: 14 })) : null),
      h('div', { className: 'cal-viewswitch', role: 'tablist', 'aria-label': '日历视图' },
        ...['month', 'week', 'day', 'agenda'].map((key) => h('button', {
          key, type: 'button', role: 'tab', 'aria-selected': view === key && !showSearch,
          className: `cal-view-tab${view === key ? ' is-active' : ''}`, title: CAL_VIEW_NAMES[key],
          onClick: () => changeView(key),
        }, h(CalIcon, { name: CAL_VIEW_ICONS[key], size: 15 }), h('span', null, CAL_VIEW_LABELS[key]))))));

  const banner = snapshotError
    ? h('div', { className: 'cal-banner cal-banner--error', role: 'status' },
      h(CalIcon, { name: 'alert', size: 16 }),
      h('span', { className: 'cal-banner-text' }, `无法刷新日程：${snapshotError}`),
      h('button', { type: 'button', className: 'cal-btn cal-btn--ghost cal-btn--small', onClick: () => refreshSnapshot() }, '重试'))
    : loadWarning
      ? h('div', { className: 'cal-banner cal-banner--warning', role: 'status' },
        h(CalIcon, { name: 'alert', size: 16 }), h('span', { className: 'cal-banner-text' }, `数据提示：${loadWarning}`))
      : null;

  function renderOccError() {
    return h('div', { className: 'cal-center-state cal-center-state--inline' },
      h(CalEmpty, { icon: 'alert', title: '无法加载日程', text: occError },
        h('button', { type: 'button', className: 'cal-btn cal-btn--primary', onClick: () => setOccNonce((n) => n + 1) }, '重试')));
  }

  let mainContent = null;
  if (allCalendarsHidden) {
    mainContent = h('div', { className: 'cal-center-state cal-center-state--inline' },
      h(CalEmpty, { icon: 'calendar', title: '所有日历都已隐藏', text: '在左侧「我的日历」中勾选要显示的日历，或者一次显示全部。' },
        h('button', { type: 'button', className: 'cal-btn cal-btn--primary', disabled: Boolean(calendarBusyId), onClick: handleShowAllCalendars }, '显示全部日历')));
  } else if (showSearch) {
    mainContent = h(CalendarSearchResults, {
      query: searchQuery, events: visibleEvents, timeFormat, todayKey, onOpenEvent: openEventFromSearch,
    });
  } else if (view === 'month') {
    if (occError) {
      mainContent = renderOccError();
    } else if (occLoading && occurrences.length === 0) {
      mainContent = h('div', { className: 'cal-center-state cal-center-state--inline' }, h(CalSpinner, { label: '正在载入本月日程…' }));
    } else {
      const byDay = calIndexOccurrencesByDay(occurrences, mainFromKey, mainToKey);
      mainContent = h('section', { className: 'cal-view cal-view--month', 'aria-label': '月视图' },
        h(MonthView, {
          cursorKey, selectedKey, todayKey, byDay, weekStart, timeFormat,
          onSelectDay: setSelectedKey, onOpenDay: openDay,
          onOpenOccurrence: openOccurrence,
          onMoveOccurrence: handleMoveOccurrence,
          onCreateAt: openCreate,
        }),
        occLoading ? h('div', { className: 'cal-view-loading' }, h(CalSpinner, { label: '正在更新…', small: true })) : null);
    }
  } else if (view === 'agenda') {
    if (occError) {
      mainContent = renderOccError();
    } else if (occLoading && occurrences.length === 0) {
      mainContent = h('div', { className: 'cal-center-state cal-center-state--inline' }, h(CalSpinner, { label: '正在载入议程…' }));
    } else {
      mainContent = h('div', { className: 'cal-view cal-view--agenda', 'aria-label': '议程视图' },
        h(AgendaView, {
          fromKey: mainFromKey, toKey: mainToKey, occurrences, timeFormat, todayKey,
          onOpenOccurrence: openOccurrence, onCreateAt: (key) => openCreate(key), onOpenDay: openDay,
        }),
        occLoading ? h('div', { className: 'cal-view-loading' }, h(CalSpinner, { label: '正在更新…', small: true })) : null);
    }
  } else {
    if (occError) {
      mainContent = renderOccError();
    } else if (occLoading && occurrences.length === 0) {
      mainContent = h('div', { className: 'cal-center-state cal-center-state--inline' }, h(CalSpinner, { label: '正在载入日程…' }));
    } else {
      mainContent = h('section', { className: 'cal-view cal-view--time', 'aria-label': CAL_VIEW_NAMES[view] },
        h(TimeGridView, {
          mode: view, cursorKey, todayKey, nowMs, occurrences, weekStart, timeFormat,
          onOpenOccurrence: openOccurrence, onCreateAt: openCreate, onOpenDay: openDay,
          onMoveOccurrence: handleMoveOccurrence,
        }),
        occLoading ? h('div', { className: 'cal-view-loading' }, h(CalSpinner, { label: '正在更新…', small: true })) : null);
    }
  }

  return h('div', { className: 'cal-root' },
    h(CalendarSidebar, {
      connection, cursorKey, selectedKey, todayKey, weekStart, timeFormat, revision,
      upcoming, upcomingLoading, storageError: snapshotError,
      calendars, defaultCalendarId, calendarBusyId,
      onNew: () => openCreate(selectedKey || todayKey),
      onSelectDate: selectDateFromMini, onOpenOccurrence: openOccurrence,
      onToggleCalendar: handleToggleCalendar, onAddCalendar: openCalendarCreate,
      onEditCalendar: openCalendarEdit, onSetDefaultCalendar: handleSetDefaultCalendar,
    }),
    h('main', { className: 'cal-main' },
      topbar,
      banner,
      h('div', { className: 'cal-content' }, mainContent)),
    editor ? h(EventEditor, {
      key: editor.key, mode: editor.mode, initialForm: editor.initialForm,
      occurrence: editor.occurrence, master: editor.master, timeFormat,
      busy: editorBusy, error: editorError, onClose: closeEditor,
      onSave: handleEditorSave, onDelete: handleEditorDelete,
      calendars, onDuplicate: handleDuplicate,
    }) : null,
    calendarDialog ? h(CalendarEditDialog, {
      key: calendarDialog.key, mode: calendarDialog.mode, calendar: calendarDialog.calendar,
      busy: calendarBusy, error: calendarError,
      isDefault: Boolean(calendarDialog.calendar && calendarDialog.calendar.id === defaultCalendarId),
      onClose: closeCalendarDialog, onSave: handleSaveCalendar, onDelete: handleDeleteCalendar,
    }) : null,
    conflict ? h(ConflictDialog, {
      conflicts: conflict.conflicts, busy: editorBusy, timeFormat, todayKey,
      onCancel: () => { if (!editorBusy) setConflict(null); },
      onConfirm: handleConflictConfirm,
    }) : null,
    settingsOpen ? h(SettingsDialog, {
      settings, busy: settingsBusy, error: settingsError,
      onClose: () => { if (!settingsBusy) setSettingsOpen(false); }, onSave: handleSaveSettings,
    }) : null,
    importResult ? h(ImportResultModal, { result: importResult, onClose: () => setImportResult(null) }) : null,
    h(CalToast, { toast, onDismiss: () => setToast(null) }),
    h('input', {
      ref: fileInputRef, type: 'file', accept: '.ics,text/calendar', className: 'cal-file-input',
      style: { display: 'none' }, tabIndex: -1, 'aria-hidden': 'true', onChange: handleImportFile,
    }));
}
