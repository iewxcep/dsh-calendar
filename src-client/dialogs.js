// Settings and import-result dialogs.

function SettingsDialog(props) {
  const { settings, busy, error, onClose, onSave } = props;
  const [form, setForm] = React.useState(() => ({
    defaultReminders: Array.isArray(settings.defaultReminders) ? settings.defaultReminders.slice() : [10],
    defaultDuration: settings.defaultDuration || 60,
    weekStart: settings.weekStart === 0 ? 0 : 1,
    timeFormat: settings.timeFormat === '12h' ? '12h' : '24h',
  }));
  const [localError, setLocalError] = React.useState('');
  const [providerNotice, setProviderNotice] = React.useState('');

  function update(key, value) { setLocalError(''); setForm((prev) => ({ ...prev, [key]: value })); }
  function addReminder(minutes) { if (!Number.isFinite(minutes)) return; update('defaultReminders', [...new Set([...form.defaultReminders, minutes])].sort((a, b) => a - b)); }
  function removeReminder(minutes) { update('defaultReminders', form.defaultReminders.filter((m) => m !== minutes)); }
  function submit() {
    if (busy) return;
    if (![5, 10, 15, 30, 60, 90, 120, 240, 480, 720, 1440].includes(Number(form.defaultDuration))) {
      setLocalError('默认时长无效'); return;
    }
    if (![0, 1].includes(form.weekStart)) { setLocalError('每周开始日无效'); return; }
    if (!['12h', '24h'].includes(form.timeFormat)) { setLocalError('时间格式无效'); return; }
    if (!Array.isArray(form.defaultReminders) || form.defaultReminders.some((m) => !Number.isInteger(m) || m < 0)) {
      setLocalError('默认提醒设置无效'); return;
    }
    setLocalError('');
    onSave({
      defaultReminders: [...new Set(form.defaultReminders)].sort((a, b) => a - b),
      defaultDuration: Number(form.defaultDuration),
      weekStart: Number(form.weekStart),
      timeFormat: form.timeFormat,
    });
  }
  const reminderOptions = CAL_REMINDER_PRESETS.filter((m) => !form.defaultReminders.includes(m));
  const shownError = localError || error || '';
  const durationOptions = [15, 30, 45, 60, 90, 120, 240, 480];

  return h(CalModal, {
    title: '日历设置', subtitle: '保存后立即应用；数据只保存在本机', icon: 'sliders', onClose, busy, size: 'md',
    footer: h('div', { className: 'cal-editor-foot' },
      h('span', { className: 'cal-kbd-hint' }, '设置只影响新创建的日程与显示方式'),
      h('div', { className: 'cal-foot-actions' },
        h('button', { type: 'button', className: 'cal-btn cal-btn--ghost', disabled: busy, onClick: onClose }, '取消'),
        h('button', { type: 'button', className: 'cal-btn cal-btn--primary', disabled: busy, onClick: submit },
          busy ? h(CalSpinner, { label: '', small: true }) : null, h('span', null, busy ? '正在保存…' : '保存设置')))),
  },
    shownError ? h('div', { className: 'cal-form-error', role: 'alert' }, h(CalIcon, { name: 'alert', size: 16 }), h('span', null, shownError)) : null,
    h('div', { className: 'cal-form-grid' },
      h('div', { className: 'cal-field' },
        h('label', { className: 'cal-field-label', htmlFor: 'cal-set-duration' }, '默认日程时长'),
        h('select', {
          id: 'cal-set-duration', className: 'cal-select', value: form.defaultDuration, disabled: busy,
          onChange: (event) => update('defaultDuration', Number(event.target.value)),
        }, ...durationOptions.map((m) => h('option', { key: m, value: m }, calDurationLabel(m))))),
      h('div', { className: 'cal-field' },
        h('label', { className: 'cal-field-label', htmlFor: 'cal-set-week' }, '每周开始于'),
        h('select', {
          id: 'cal-set-week', className: 'cal-select', value: form.weekStart, disabled: busy,
          onChange: (event) => update('weekStart', Number(event.target.value)),
        }, h('option', { value: 1 }, '周一'), h('option', { value: 0 }, '周日')))),
    h('div', { className: 'cal-field' },
      h('label', { className: 'cal-field-label', htmlFor: 'cal-set-time' }, '时间格式'),
      h('select', {
        id: 'cal-set-time', className: 'cal-select', value: form.timeFormat, disabled: busy,
        onChange: (event) => update('timeFormat', event.target.value),
      }, h('option', { value: '24h' }, '24 小时制（14:30）'), h('option', { value: '12h' }, '12 小时制（2:30 PM）'))),
    h(CalField, { label: '新日程的默认提醒', hint: '新创建日程时预先选中，可逐条移除' },
      h('div', { className: 'cal-reminders' },
        ...form.defaultReminders.map((minutes) => h('span', { key: minutes, className: 'cal-reminder-chip' },
          h(CalIcon, { name: 'bell', size: 13 }), h('span', null, calReminderLabel(minutes)),
          h('button', {
            type: 'button', className: 'cal-chip-remove', 'aria-label': `移除默认提醒：${calReminderLabel(minutes)}`, disabled: busy,
            onClick: () => removeReminder(minutes),
          }, h(CalIcon, { name: 'x', size: 12 })))),
        form.defaultReminders.length === 0 ? h('span', { className: 'cal-field-hint' }, '没有默认提醒') : null,
        reminderOptions.length > 0 ? h('select', {
          className: 'cal-select cal-select--compact cal-reminder-add', value: '', disabled: busy, 'aria-label': '添加默认提醒',
          onChange: (event) => { const value = event.target.value; event.target.value = ''; if (value !== '') addReminder(Number(value)); },
        }, h('option', { value: '' }, '添加提醒…'), ...reminderOptions.map((m) => h('option', { key: m, value: m }, calReminderLabel(m)))) : null)),
    h('p', { className: 'cal-settings-note' }, h(CalIcon, { name: 'info', size: 15 }), h('span', null, '提醒仅通过日历面板与 DSH 内通知显示；关闭 DSH 期间错过的提醒会在下次打开时按有效宽限时间补发。')),
    h('section', { className: 'cal-providers', 'aria-label': '连接外部日历' },
      h('div', { className: 'cal-providers-head' },
        h('h3', { className: 'cal-providers-title' }, h(CalIcon, { name: 'link', size: 15 }), h('span', null, '连接外部日历')),
        h('span', { className: 'cal-providers-badge' }, '即将支持')),
      h('p', { className: 'cal-providers-desc' }, '当前版本为本地模式。Google 日历与 Outlook 的双向同步已预留连接入口，将在后续版本接入 OAuth；现在可用 .ics 导入导出迁移日程。'),
      h('div', { className: 'cal-providers-grid' },
        ...CAL_EXTERNAL_PROVIDERS.map((provider) => h('div', {
          key: provider.id, className: 'cal-provider-card', 'data-provider': provider.id,
        },
          h('span', { className: 'cal-provider-mark cal-provider-mark--' + provider.id, 'aria-hidden': 'true' }, provider.mark),
          h('span', { className: 'cal-provider-info' },
            h('span', { className: 'cal-provider-name' }, provider.name),
            h('span', { className: 'cal-provider-meta' }, provider.meta)),
          h('button', {
            type: 'button', className: 'cal-provider-btn', 'aria-label': `${provider.name}：连接入口（即将支持）`,
            onClick: () => setProviderNotice(`${provider.name} 连接尚未开放：后续版本将在此接入 OAuth 与双向同步。当前请使用 .ics 导入导出。`),
          }, '连接'))),
      providerNotice ? h('p', { className: 'cal-provider-notice', role: 'status' }, h(CalIcon, { name: 'info', size: 14 }), h('span', null, providerNotice)) : null)));
}

function ImportResultModal({ result, onClose }) {
  const imported = Number(result && result.imported) || 0;
  const skipped = Number(result && result.skipped) || 0;
  const warnings = result && Array.isArray(result.warnings) ? result.warnings : [];
  return h(CalModal, {
    title: '导入结果', subtitle: '来自 .ics 日历文件', icon: imported > 0 ? 'check' : 'upload', onClose, size: 'md',
    footer: h('div', { className: 'cal-editor-foot' },
      h('span', { className: 'cal-kbd-hint' }, imported > 0 ? '导入的日程已经可以在此日历中查看' : '没有日程被写入，现有日程保持不变'),
      h('div', { className: 'cal-foot-actions' }, h('button', { type: 'button', className: 'cal-btn cal-btn--primary', onClick: onClose }, '完成'))),
  },
    h('div', { className: 'cal-import-stats' },
      h('div', { className: 'cal-import-stat is-ok' },
        h('span', { className: 'cal-import-number' }, imported),
        h('span', { className: 'cal-import-label' }, '已导入')),
      h('div', { className: 'cal-import-stat' + (skipped > 0 ? ' is-skip' : '') },
        h('span', { className: 'cal-import-number' }, skipped),
        h('span', { className: 'cal-import-label' }, '已跳过'))),
    warnings.length > 0 ? h('div', { className: 'cal-import-warnings' },
      h('h3', { className: 'cal-import-subtitle' }, h(CalIcon, { name: 'alert', size: 16 }), '提示'),
      h('ul', { className: 'cal-import-list' }, ...warnings.map((text, index) => h('li', { key: index }, text)))) : null,
    h('p', { className: 'cal-import-note' }, h(CalIcon, { name: 'info', size: 15 }),
      h('span', null, imported > 0
        ? `导入 ${imported} 条日程。重复规则、全天日程与提醒已尽量保留，导入后请抽查几项。`
        : '没有新增日程。可能是文件为空、全部条目与现有日程重复，或文件格式不受支持。')));
}

function CalendarEditDialog(props) {
  const { mode, calendar, busy, error, isDefault, onClose, onSave, onDelete } = props;
  const editMode = mode === 'edit';
  const [form, setForm] = React.useState(() => ({
    name: calendar && calendar.name ? calendar.name : '',
    color: calendar && CAL_COLORS.includes(calendar.color) ? calendar.color : CAL_COLORS[0],
    visible: calendar ? calendar.visible !== false : true,
  }));
  const [localError, setLocalError] = React.useState('');
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const shownError = localError || error || '';

  function update(key, value) {
    setLocalError('');
    setForm((prev) => ({ ...prev, [key]: value }));
  }
  function submit() {
    if (busy) return;
    const name = String(form.name || '').trim();
    if (!name) { setLocalError('请填写日历名称'); return; }
    if (name.length > 100) { setLocalError('日历名称不能超过 100 个字符'); return; }
    if (!CAL_COLORS.includes(form.color)) { setLocalError('请选择有效的日历颜色'); return; }
    setLocalError('');
    onSave({ name, color: form.color, visible: Boolean(form.visible) });
  }

  return h(CalModal, {
    title: editMode ? '编辑日历' : '新建日历', subtitle: editMode ? '修改颜色会同步更新其中的全部日程' : '用日历分类你的生活与工作',
    icon: editMode ? 'edit' : 'calendarPlus', onClose, busy, size: 'md',
    footer: confirmDelete
      ? h('div', { className: 'cal-editor-foot cal-editor-foot--confirm' },
        h('span', { className: 'cal-delete-text' }, h(CalIcon, { name: 'alert', size: 17 }),
          '删除日历会永久删除其中的全部日程，且无法恢复。'),
        h('div', { className: 'cal-foot-actions' },
          h('button', { type: 'button', className: 'cal-btn cal-btn--ghost', disabled: busy, onClick: () => setConfirmDelete(false) }, '保留日历'),
          h('button', { type: 'button', className: 'cal-btn cal-btn--danger', disabled: busy, onClick: () => onDelete() }, busy ? '正在删除…' : '确认删除')))
      : h('div', { className: 'cal-editor-foot' },
        editMode
          ? (onDelete ? h('button', {
            type: 'button', className: 'cal-btn cal-btn--ghost cal-btn--danger-text', disabled: busy || isDefault,
            title: isDefault ? '默认日历不能删除，请先把其他日历设为默认' : '删除这个日历',
            onClick: () => { setLocalError(''); setConfirmDelete(true); },
          }, h(CalIcon, { name: 'trash', size: 16 }), '删除日历') : h('span'))
          : h('span', { className: 'cal-kbd-hint' }, '日程只保存在这台设备上'),
        h('div', { className: 'cal-foot-actions' },
          h('button', { type: 'button', className: 'cal-btn cal-btn--ghost', disabled: busy, onClick: onClose }, '取消'),
          h('button', { type: 'button', className: 'cal-btn cal-btn--primary', disabled: busy, onClick: submit },
            busy ? h(CalSpinner, { label: '', small: true }) : null,
            h('span', null, busy ? '正在保存…' : editMode ? '保存日历' : '创建日历')))),
  },
  shownError ? h('div', { className: 'cal-form-error', role: 'alert' }, h(CalIcon, { name: 'alert', size: 16 }), h('span', null, shownError)) : null,
  h('div', { className: 'cal-field' },
    h('label', { className: 'cal-field-label', htmlFor: 'cal-cal-name' }, '日历名称'),
    h('input', {
      id: 'cal-cal-name', className: 'cal-input', type: 'text', value: form.name, maxLength: 100,
      placeholder: '例如：工作、个人、学习', autoFocus: true, disabled: busy,
      onChange: (event) => update('name', event.target.value),
      onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); submit(); } },
    })),
  h('div', { className: 'cal-field' },
    h('span', { className: 'cal-field-label' }, '日历颜色'),
    h('div', { className: 'cal-swatches', role: 'group', 'aria-label': '日历颜色' },
      ...CAL_COLORS.map((color) => h('button', {
        key: color, type: 'button', className: `cal-swatch cal-c-${color}${form.color === color ? ' is-selected' : ''}`,
        'aria-label': `颜色：${calColorLabel(color)}`, title: calColorLabel(color), 'aria-pressed': form.color === color, disabled: busy,
        onClick: () => update('color', color),
      }, form.color === color ? h(CalIcon, { name: 'check', size: 14 }) : null))),
    h('p', { className: 'cal-field-hint' }, '新日程会继承所属日历的颜色；修改颜色会同步更新现有日程。')),
  editMode ? h('label', { className: 'cal-cal-visible-option' },
    h('input', { type: 'checkbox', checked: form.visible, disabled: busy, onChange: (event) => update('visible', event.target.checked) }),
    h('span', null, '在日历视图中显示这个日历'),
    h('span', { className: 'cal-field-hint' }, '隐藏后日程和提醒仍会保留')) : null,
  editMode && isDefault ? h('p', { className: 'cal-settings-note' }, h(CalIcon, { name: 'star', size: 15 }), h('span', null, '这是默认日历：新日程默认归属这里，且不能删除。')) : null);
}

function ConflictDialog(props) {
  const { conflicts, busy, timeFormat, todayKey, onCancel, onConfirm } = props;
  const list = Array.isArray(conflicts) ? conflicts : [];
  return h(CalModal, {
    title: '检测到时间冲突', subtitle: '这些日程与当前日程的时间重叠', icon: 'alert', onClose: onCancel, busy, size: 'md',
    footer: h('div', { className: 'cal-editor-foot' },
      h('span', { className: 'cal-kbd-hint' }, '仍然保存会保留两个日程，不做自动合并'),
      h('div', { className: 'cal-foot-actions' },
        h('button', { type: 'button', className: 'cal-btn cal-btn--ghost', disabled: busy, onClick: onCancel }, '返回修改'),
        h('button', { type: 'button', className: 'cal-btn cal-btn--primary', disabled: busy, onClick: onConfirm },
          busy ? h(CalSpinner, { label: '', small: true }) : null,
          h('span', null, busy ? '正在保存…' : '仍然保存')))),
  },
  h('div', { className: 'cal-conflict-intro' },
    h(CalIcon, { name: 'info', size: 15 }),
    h('span', null, `发现 ${list.length} 个日程与本次时间重叠：`)),
  h('div', { className: 'cal-conflict-list' },
    ...list.map((occ) => h('div', { key: occ.occurrenceId, className: `cal-conflict-item cal-c-${occ.color || 'blue'}` },
      h('span', { className: 'cal-conflict-mark', 'aria-hidden': 'true' }),
      h('span', { className: 'cal-conflict-main' },
        h('span', { className: 'cal-conflict-title' }, occ.title || '（无标题）'),
        h('span', { className: 'cal-conflict-when' }, calWhenLabel(occ, timeFormat, todayKey)))))),
  h('p', { className: 'cal-settings-note' }, h(CalIcon, { name: 'info', size: 15 }),
    h('span', null, '你可以返回调整时间，或者确认后仍然保存（例如需要同时参加两件事）。')));
}
