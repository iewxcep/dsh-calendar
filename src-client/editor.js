// Event editor dialog: create or edit one event, one occurrence of a recurring
// series, or the whole series. All fields are controlled; validation mirrors
// the host's rules without making a round trip for simple mistakes.

function calSwitchAllDay(form, nextAllDay) {
  if (Boolean(form.allDay) === Boolean(nextAllDay)) return form;
  if (nextAllDay) {
    const startKey = String(form.start || '').slice(0, 10);
    let endKey = String(form.end || '').slice(0, 10);
    const endIsMidnight = String(form.end || '').slice(11, 16) === '00:00';
    if (startKey && endKey && endKey > startKey && endIsMidnight) endKey = calAddDaysKey(endKey, -1);
    if (endKey < startKey) endKey = startKey;
    return { ...form, allDay: true, start: startKey, end: endKey };
  }
  const startKey = String(form.start || '').slice(0, 10);
  const endKey = String(form.end || '').slice(0, 10);
  const start = `${startKey}T09:00`;
  let end = `${endKey}T10:00`;
  if (!endKey || end <= start) end = `${startKey}T10:00`;
  return { ...form, allDay: false, start, end };
}

function EventEditor(props) {
  const {
    mode, initialForm, occurrence, master, timeFormat, calendars, busy, error, onClose, onSave, onDelete, onDuplicate,
  } = props;
  const editMode = mode === 'edit';
  const series = Boolean(editMode && occurrence && occurrence.recurrence);
  const overrideEvent = Boolean(editMode && occurrence && occurrence.parentId);
  const initialScope = series && occurrence.startStamp !== occurrence.start ? 'instance' : 'all';
  const [form, setForm] = React.useState(initialForm);
  const [scope, setScope] = React.useState(initialScope);
  const [localError, setLocalError] = React.useState('');
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const endTouchedRef = React.useRef(false);
  const timesTouchedRef = React.useRef(false);
  const weekdaysTouchedRef = React.useRef(false);

  const canEditRecurrence = !overrideEvent && (!series || scope === 'all');
  const recurrence = form.recurrence;

  function clearError() { if (localError) setLocalError(''); }

  function handleChange(key, value) {
    clearError();
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function handleAllDayToggle() {
    clearError();
    timesTouchedRef.current = true;
    endTouchedRef.current = false;
    setForm((prev) => calSwitchAllDay(prev, !prev.allDay));
  }

  function handleStartChange(value) {
    clearError();
    timesTouchedRef.current = true;
    setForm((prev) => {
      let rec = prev.recurrence;
      if (rec && rec.freq === 'weekly' && !weekdaysTouchedRef.current) {
        rec = { ...rec, daysOfWeek: [calWeekdayOf(value.slice(0, 10))] };
      }
      if (prev.allDay) {
        const span = Math.max(0, calDiffDays(prev.start, prev.end));
        return { ...prev, start: value, end: calAddDaysKey(value, span), recurrence: rec };
      }
      const oldStart = calMsFromLocalInput(prev.start);
      const oldEnd = calMsFromLocalInput(prev.end);
      const newStart = calMsFromLocalInput(value);
      const duration = oldEnd - oldStart;
      let nextEnd = prev.end;
      if (!endTouchedRef.current || newStart >= oldEnd) {
        if (Number.isFinite(duration) && duration > 0 && Number.isFinite(newStart)) nextEnd = calLocalInputFromMs(newStart + duration);
      }
      return { ...prev, start: value, end: nextEnd, recurrence: rec };
    });
  }

  function handleEndChange(value) {
    clearError();
    timesTouchedRef.current = true;
    endTouchedRef.current = true;
    setForm((prev) => ({ ...prev, end: value }));
  }

  function changeScope(nextScope) {
    if (nextScope === scope) return;
    clearError();
    setConfirmDelete(false);
    const base = nextScope === 'instance' ? occurrence : master;
    const baseForm = base ? calToForm(base, timeFormat) : null;
    setScope(nextScope);
    if (baseForm) {
      setForm((prev) => ({
        ...prev,
        start: baseForm.start, end: baseForm.end, allDay: baseForm.allDay,
        calendarId: baseForm.calendarId, color: baseForm.color,
        recurrence: nextScope === 'instance' ? null : (baseForm.recurrence || null),
      }));
    }
    timesTouchedRef.current = false;
    endTouchedRef.current = false;
    weekdaysTouchedRef.current = false;
  }

  function setFreq(freq) {
    clearError();
    setForm((prev) => {
      if (freq === 'none') return { ...prev, recurrence: null };
      const old = prev.recurrence || {};
      const startKey = String(prev.start || '').slice(0, 10);
      const next = { freq, interval: Number(old.interval) || 1, endType: old.endType || 'never' };
      if (freq === 'weekly') {
        next.daysOfWeek = Array.isArray(old.daysOfWeek) && old.daysOfWeek.length ? old.daysOfWeek.slice() : [calWeekdayOf(startKey)];
      }
      if (old.endType === 'until' && old.until) next.until = old.until;
      if (old.endType === 'count' && old.count) next.count = old.count;
      return { ...prev, recurrence: next };
    });
    weekdaysTouchedRef.current = false;
  }

  function updateRecurrence(patch) {
    clearError();
    setForm((prev) => (prev.recurrence ? { ...prev, recurrence: { ...prev.recurrence, ...patch } } : prev));
  }

  function toggleWeekday(day) {
    if (!recurrence) return;
    clearError();
    weekdaysTouchedRef.current = true;
    const current = Array.isArray(recurrence.daysOfWeek) ? recurrence.daysOfWeek : [];
    const has = current.includes(day);
    if (has && current.length === 1) return;
    const next = has ? current.filter((d) => d !== day) : [...current, day];
    next.sort((a, b) => a - b);
    updateRecurrence({ daysOfWeek: next });
  }

  function addReminder(minutes) {
    if (!Number.isFinite(minutes)) return;
    clearError();
    setForm((prev) => ({ ...prev, reminders: [...new Set([...prev.reminders, minutes])].sort((a, b) => a - b) }));
  }

  function removeReminder(minutes) {
    clearError();
    setForm((prev) => ({ ...prev, reminders: prev.reminders.filter((m) => m !== minutes) }));
  }

  function handleSubmit() {
    if (busy || confirmDelete) return;
    const message = calValidateForm(form);
    if (message) { setLocalError(message); return; }
    setLocalError('');
    const patch = calFormPatch(form);
    if (series && scope === 'instance') patch.recurrence = null;
    if (overrideEvent) patch.recurrence = null;
    onSave(patch, series ? scope : 'all');
  }

  function handleCalendarChange(calendarId) {
    clearError();
    const calendar = calFindCalendar(calendars, calendarId);
    setForm((prev) => ({ ...prev, calendarId, color: calendar ? calendar.color : prev.color }));
  }

  React.useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        handleSubmit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const shownError = localError || error || '';
  const startMs = form.allDay ? NaN : calMsFromLocalInput(form.start);
  const endMs = form.allDay ? NaN : calMsFromLocalInput(form.end);
  const durationMinutes = !form.allDay && Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
    ? Math.round((endMs - startMs) / 60000) : NaN;
  const reminderOptions = CAL_REMINDER_PRESETS.filter((m) => !form.reminders.includes(m));
  const weekOrder = Array.from({ length: 7 }, (_, i) => (form.recurrence && Array.isArray(form.recurrence.daysOfWeek) && form.recurrence.daysOfWeek.length
    ? (Math.min(...form.recurrence.daysOfWeek) + i) % 7 : i));
  const editWhen = editMode && occurrence ? calWhenLabel(occurrence, timeFormat, calKeyFromDate(new Date())) : '';

  const titleInput = h('input', {
    className: 'cal-editor-title', type: 'text', value: form.title, maxLength: 500,
    placeholder: '添加标题', 'aria-label': '日程标题', autoFocus: true, disabled: busy,
    onChange: (event) => handleChange('title', event.target.value),
  });

  const dateTimeRow = h('div', { className: 'cal-form-grid' },
    h('div', { className: 'cal-field' },
      h('label', { className: 'cal-field-label', htmlFor: 'cal-ed-start' }, '开始'),
      h('input', {
        id: 'cal-ed-start', className: 'cal-input', type: form.allDay ? 'date' : 'datetime-local',
        value: form.allDay ? form.start : String(form.start).slice(0, 16), disabled: busy,
        onChange: (event) => handleStartChange(event.target.value.slice(0, form.allDay ? 10 : 16)),
      }),
      !form.allDay ? h('span', { className: 'cal-field-hint' }, h(CalIcon, { name: 'clock', size: 12 }), ' 本机时区') : null),
    h('div', { className: 'cal-field' },
      h('label', { className: 'cal-field-label', htmlFor: 'cal-ed-end' }, '结束'),
      h('input', {
        id: 'cal-ed-end', className: 'cal-input', type: form.allDay ? 'date' : 'datetime-local',
        value: form.allDay ? form.end : String(form.end).slice(0, 16), disabled: busy,
        onChange: (event) => handleEndChange(event.target.value.slice(0, form.allDay ? 10 : 16)),
      }),
      Number.isFinite(durationMinutes) ? h('span', { className: 'cal-field-hint' }, `时长：${calDurationLabel(durationMinutes)}`) : null));

  const allDayToggle = h('button', {
    type: 'button', role: 'switch', 'aria-checked': Boolean(form.allDay), className: `cal-switch${form.allDay ? ' is-on' : ''}`,
    disabled: busy, onClick: handleAllDayToggle, title: form.allDay ? '切换为定时日程' : '切换为全天日程',
  }, h('span', { className: 'cal-switch-thumb', 'aria-hidden': 'true' }));

  let recurrenceSection = null;
  if (canEditRecurrence) {
    const endType = recurrence ? recurrence.endType || 'never' : 'never';
    const currentWeekOrder = weekOrder;
    recurrenceSection = h('div', { className: 'cal-recurrence' },
      h('div', { className: 'cal-field-label-row' }, h('span', { className: 'cal-field-label' }, '重复'), h(CalIcon, { name: 'repeat', size: 14, className: 'cal-field-icon' })),
      h('select', {
        className: 'cal-select', value: recurrence ? recurrence.freq : 'none', disabled: busy,
        'aria-label': '重复频率', onChange: (event) => setFreq(event.target.value),
      },
        h('option', { value: 'none' }, '不重复'),
        h('option', { value: 'daily' }, '每天'),
        h('option', { value: 'weekly' }, '每周'),
        h('option', { value: 'monthly' }, '每月'),
        h('option', { value: 'yearly' }, '每年')),
      recurrence ? h('div', { className: 'cal-recurrence-body' },
        h('div', { className: 'cal-recurrence-row' },
          h('span', { className: 'cal-recurrence-text' }, '每'),
          h('input', {
            className: 'cal-input cal-input--tiny', type: 'number', min: 1, max: 99, step: 1, value: recurrence.interval || 1,
            'aria-label': '重复间隔', disabled: busy,
            onChange: (event) => updateRecurrence({ interval: event.target.value === '' ? '' : Number(event.target.value) }),
          }),
          h('span', { className: 'cal-recurrence-text' }, { daily: '天', weekly: '周', monthly: '个月', yearly: '年' }[recurrence.freq] || '天'),
          recurrence.freq === 'weekly' ? h('span', { className: 'cal-field-hint' }, `开始于 ${calWeekdayName(String(form.start).slice(0, 10))}`) : null),
        recurrence.freq === 'weekly' ? h('div', { className: 'cal-weekday-picker', role: 'group', 'aria-label': '每周重复的星期几' },
          ...currentWeekOrder.map((day) => {
            const selected = recurrence.daysOfWeek.includes(day);
            return h('button', {
              key: day, type: 'button', className: `cal-weekday${selected ? ' is-selected' : ''}`, 'aria-pressed': selected,
              'aria-label': `周${CAL_WEEKDAYS[day]}`, disabled: busy || (selected && recurrence.daysOfWeek.length === 1),
              onClick: () => toggleWeekday(day),
            }, CAL_WEEKDAYS[day]);
          })) : null,
        h('div', { className: 'cal-recurrence-row cal-recurrence-end' },
          h('span', { className: 'cal-recurrence-text' }, '结束'),
          h('select', {
            className: 'cal-select cal-select--compact', value: endType, disabled: busy, 'aria-label': '重复结束方式',
            onChange: (event) => {
              const value = event.target.value;
              if (value === 'until') updateRecurrence({ endType: 'until', until: recurrence.until || String(form.start).slice(0, 10) });
              else if (value === 'count') updateRecurrence({ endType: 'count', count: recurrence.count || 10 });
              else updateRecurrence({ endType: 'never' });
            },
          },
            h('option', { value: 'never' }, '永不'),
            h('option', { value: 'until' }, '于日期'),
            h('option', { value: 'count' }, '指定次数')),
          endType === 'until' ? h('input', {
            className: 'cal-input cal-input--date', type: 'date', value: recurrence.until || String(form.start).slice(0, 10),
            disabled: busy, 'aria-label': '重复结束日期',
            onChange: (event) => updateRecurrence({ until: event.target.value.slice(0, 10) }),
          }) : null,
          endType === 'count' ? h('span', { className: 'cal-recurrence-count' },
            h('input', {
              className: 'cal-input cal-input--tiny', type: 'number', min: 1, max: 1000, step: 1,
              value: recurrence.count || 10, disabled: busy, 'aria-label': '重复次数',
              onChange: (event) => updateRecurrence({ count: event.target.value === '' ? '' : Number(event.target.value) }),
            }), h('span', { className: 'cal-recurrence-text' }, '次')) : null),
        h('p', { className: 'cal-recurrence-hint' }, calFormatRecurrence(recurrence) || '设置重复规则')) : null);
  } else if (series && scope === 'instance') {
    recurrenceSection = h('div', { className: 'cal-scope-note' },
      h(CalIcon, { name: 'repeat', size: 14 }),
      h('span', null, '这次单独修改不会改变重复规则，其他场次保持原样。'));
  } else if (overrideEvent) {
    recurrenceSection = h('div', { className: 'cal-scope-note' },
      h(CalIcon, { name: 'repeat', size: 14 }),
      h('span', null, '这是从重复系列中单独调整的一次日程，无法在这里修改重复规则。'));
  }

  const scopeSection = series ? h('div', { className: 'cal-scope', role: 'radiogroup', 'aria-label': '更改范围' },
    h('div', { className: 'cal-field-label-row' }, h('span', { className: 'cal-field-label' }, '更改范围'), h('span', { className: 'cal-field-hint' }, editWhen)),
    h('div', { className: 'cal-scope-options' },
      h('label', { className: `cal-scope-option${scope === 'instance' ? ' is-selected' : ''}` },
        h('input', { type: 'radio', name: 'cal-scope', checked: scope === 'instance', disabled: busy, onChange: () => changeScope('instance') }),
        h('span', { className: 'cal-scope-copy' },
          h('span', { className: 'cal-scope-title' }, '仅此日程'),
          h('span', { className: 'cal-scope-desc' }, '只调整这一次的时间与内容。'))),
      h('label', { className: `cal-scope-option${scope === 'all' ? ' is-selected' : ''}` },
        h('input', { type: 'radio', name: 'cal-scope', checked: scope === 'all', disabled: busy, onChange: () => changeScope('all') }),
        h('span', { className: 'cal-scope-copy' },
          h('span', { className: 'cal-scope-title' }, '此系列的全部日程'),
          h('span', { className: 'cal-scope-desc' }, '修改重复规则与整个系列的时间。'))))) : null;

  const deleteSummary = series && scope === 'instance'
    ? '将只删除这一次日程，系列中的其他场次不受影响。'
    : (occurrence && occurrence.recurrence
      ? '将删除整个重复系列以及为它单独调整过的日程，且无法恢复。'
      : '删除后无法恢复这条日程。');

  return h(CalModal, {
    title: editMode ? '编辑日程' : '新建日程', subtitle: editMode ? editWhen : '日程只保存在这台设备上',
    icon: editMode ? 'edit' : 'calendarPlus', onClose, busy, size: 'wide',
    footer: confirmDelete
      ? h('div', { className: 'cal-editor-foot cal-editor-foot--confirm' },
        h('span', { className: 'cal-delete-text' }, h(CalIcon, { name: 'alert', size: 17 }), deleteSummary),
        h('div', { className: 'cal-foot-actions' },
          h('button', { type: 'button', className: 'cal-btn cal-btn--ghost', disabled: busy, onClick: () => setConfirmDelete(false) }, '保留日程'),
          h('button', { type: 'button', className: 'cal-btn cal-btn--danger', disabled: busy, onClick: () => onDelete(scope) }, busy ? '正在删除…' : '确认删除')))
      : h('div', { className: 'cal-editor-foot' },
        editMode ? h('div', { className: 'cal-ed-title-actions' },
          h('button', {
            type: 'button', className: 'cal-btn cal-btn--ghost cal-btn--danger-text', disabled: busy,
            onClick: () => { clearError(); setConfirmDelete(true); },
          }, h(CalIcon, { name: 'trash', size: 16 }), '删除'),
          onDuplicate ? h('button', {
            type: 'button', className: 'cal-btn cal-btn--ghost', disabled: busy,
            title: form.allDay ? '复制为明天同一日程（单条、不重复）' : '复制为明天同一时间（单条、不重复）',
            onClick: () => { clearError(); onDuplicate(calDuplicateForm(form)); },
          }, h(CalIcon, { name: 'copy', size: 16 }), '复制到明天') : null)
          : h('span', { className: 'cal-kbd-hint' }, 'Ctrl/⌘ + Enter 快速保存'),
        h('div', { className: 'cal-foot-actions' },
          h('button', { type: 'button', className: 'cal-btn cal-btn--ghost', disabled: busy, onClick: onClose }, '取消'),
          h('button', { type: 'button', className: 'cal-btn cal-btn--primary', disabled: busy, onClick: () => handleSubmit() },
            busy ? h(CalSpinner, { label: '', small: true }) : null,
            h('span', null, busy ? '正在保存…' : editMode ? '保存更改' : '创建日程')))),
  },
    shownError ? h('div', { className: 'cal-form-error', role: 'alert' },
      h(CalIcon, { name: 'alert', size: 16 }), h('span', null, shownError)) : null,
    titleInput,
    h('div', { className: 'cal-all-day-row' },
      h('label', { className: 'cal-switch-label' }, allDayToggle, h('span', null, '全天')),
      h('span', { className: 'cal-field-hint' }, form.allDay ? '全天日程不显示具体时间' : '在月、周、日视图双击空白处可快速创建日程')),
    dateTimeRow,
    scopeSection,
    recurrenceSection,
    h('div', { className: 'cal-editor-section' },
      h(CalField, { label: '提醒', hint: form.reminders.length ? `${form.reminders.length} 个提醒` : '可选' },
        h('div', { className: 'cal-reminders' },
          ...form.reminders.map((minutes) => h('span', { key: minutes, className: 'cal-reminder-chip' },
            h(CalIcon, { name: 'bell', size: 13 }),
            h('span', null, calReminderLabel(minutes)),
            h('button', {
              type: 'button', className: 'cal-chip-remove', 'aria-label': `移除提醒：${calReminderLabel(minutes)}`, title: '移除提醒',
              disabled: busy, onClick: () => removeReminder(minutes),
            }, h(CalIcon, { name: 'x', size: 12 })))),
          reminderOptions.length > 0 ? h('select', {
            className: 'cal-select cal-select--compact cal-reminder-add', value: '', disabled: busy, 'aria-label': '添加提醒',
            onChange: (event) => { // select actions add once and reset to placeholder
              const value = event.target.value; event.target.value = '';
              if (value !== '') addReminder(Number(value));
            },
          }, h('option', { value: '' }, '添加提醒…'), ...reminderOptions.map((m) => h('option', { key: m, value: m }, calReminderLabel(m)))) : null)),
      h('div', { className: 'cal-editor-section' },
        h(CalField, { label: '地点' },
          h('div', { className: 'cal-input-icon' },
            h(CalIcon, { name: 'mapPin', size: 16 }),
            h('input', {
              className: 'cal-input cal-input--with-icon', type: 'text', value: form.location, maxLength: 500,
              placeholder: '添加地点或会议链接', 'aria-label': '地点', disabled: busy,
              onChange: (event) => handleChange('location', event.target.value),
            }))),
        h(CalField, { label: '说明' },
          h('textarea', {
            className: 'cal-textarea', rows: 4, value: form.description, maxLength: 20000, placeholder: '添加说明、议程或备注',
            'aria-label': '说明', disabled: busy, onChange: (event) => handleChange('description', event.target.value),
          }))),
      h('div', { className: 'cal-editor-section' },
        h(CalField, { label: '所属日历', hint: '日程颜色和默认显示跟随所属日历' },
          h('div', { className: 'cal-calendar-picker' },
            h('span', { className: `cal-calendar-picker-dot cal-c-${form.color || 'blue'}`, 'aria-hidden': 'true' }),
            h('select', {
              className: 'cal-select', value: form.calendarId || '', disabled: busy, 'aria-label': '所属日历',
              onChange: (event) => handleCalendarChange(event.target.value),
            }, ...(Array.isArray(calendars) ? calendars : []).map((calendar) => h('option', { key: calendar.id, value: calendar.id }, `${calendar.name}${calendar.visible === false ? '（已隐藏）' : ''}`))))))));
}
