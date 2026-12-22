// Reminder overlay: mounted into the DSH shell via the shell.overlay slot so
// it can notify the user from any panel. The host owns fired/dismissed state;
// this component only keeps the set of currently shown cards.

let calPendingOpenReminder = null;

function ReminderOverlay(props) {
  const { connection, layout } = props;
  const [reminders, setReminders] = React.useState([]);
  const [busyRid, setBusyRid] = React.useState('');
  const [opError, setOpError] = React.useState('');
  const inflightRef = React.useRef(false);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    let pollTimer = null;

    async function poll() {
      if (inflightRef.current) return;
      inflightRef.current = true;
      try {
        const value = await calRpcCall(connection, 'reminders.poll', {});
        if (!mountedRef.current) return;
        const fresh = Array.isArray(value.reminders) ? value.reminders : [];
        if (fresh.length) {
          setReminders((prev) => {
            const seen = new Set(prev.map((item) => item.rid));
            const add = fresh.filter((item) => !seen.has(item.rid));
            return add.length ? [...prev, ...add] : prev;
          });
        }
      } catch {
        // Polling must stay silent: a transient host restart should not spam
        // the shell with errors. Explicit user actions surface their errors.
      } finally {
        inflightRef.current = false;
      }
    }

    poll();
    pollTimer = setInterval(poll, 10000);
    const onFocus = () => { poll(); };
    const onVisibility = () => { if (document.visibilityState === 'visible') poll(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      mountedRef.current = false;
      clearInterval(pollTimer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [connection]);

  const removeLocal = (rid) => setReminders((prev) => prev.filter((item) => item.rid !== rid));

  async function snooze(rid, minutes) {
    if (busyRid) return;
    setBusyRid(rid); setOpError('');
    try {
      await calRpcCall(connection, 'reminders.snooze', { rid, minutes });
      if (mountedRef.current) removeLocal(rid);
    } catch (error) {
      if (mountedRef.current) setOpError(calErrorText(error));
    } finally {
      if (mountedRef.current) setBusyRid('');
    }
  }

  async function dismiss(rid) {
    if (busyRid) return;
    setBusyRid(rid); setOpError('');
    try {
      await calRpcCall(connection, 'reminders.dismiss', { rid });
      if (mountedRef.current) removeLocal(rid);
    } catch (error) {
      if (mountedRef.current) setOpError(calErrorText(error));
    } finally {
      if (mountedRef.current) setBusyRid('');
    }
  }

  function view(reminder) {
    calPendingOpenReminder = reminder;
    try {
      if (layout && typeof layout.selectPanel === 'function') {
        Promise.resolve(layout.selectPanel(CAL_PANEL_ID)).catch(() => {});
      }
    } catch { /* opening the panel is best-effort; the event below still runs */ }
    window.dispatchEvent(new CustomEvent('dsh-calendar:open', { detail: { reminder } }));
  }

  if (reminders.length === 0) return null;
  const todayKey = calKeyFromDate(new Date());

  return h('div', { className: 'cal-reminder-host', 'aria-live': 'assertive', 'aria-label': '日历提醒' },
    ...reminders.map((rem) => {
      const busy = busyRid === rem.rid;
      const when = calWhenLabel(rem, '24h', todayKey);
      const offsetText = rem.offsetMinutes === 0 ? '日程开始' : `${calReminderLabel(rem.offsetMinutes)}提醒`;
      return h('section', { key: rem.rid, className: `cal-reminder-card cal-c-${rem.color || 'blue'}`, role: 'alert', 'aria-label': `日历提醒：${rem.title}` },
        h('div', { className: 'cal-reminder-top' },
          h('span', { className: 'cal-reminder-badge' }, h(CalIcon, { name: 'bell', size: 16 })),
          h('span', { className: 'cal-reminder-eyebrow' }, `日历提醒 · ${offsetText}`),
          h('button', {
            type: 'button', className: 'cal-icon-btn cal-reminder-close', 'aria-label': '关闭提醒', title: '关闭提醒', disabled: busy,
            onClick: () => dismiss(rem.rid),
          }, h(CalIcon, { name: 'x', size: 17 }))),
        h('h3', { className: 'cal-reminder-title' }, rem.title),
        h('p', { className: 'cal-reminder-when' }, h(CalIcon, { name: 'clock', size: 14 }), h('span', null, when)),
        rem.location ? h('p', { className: 'cal-reminder-location' }, h(CalIcon, { name: 'mapPin', size: 14 }), h('span', null, rem.location)) : null,
        rem.description ? h('p', { className: 'cal-reminder-desc' }, rem.description.length > 240 ? `${rem.description.slice(0, 240)}…` : rem.description) : null,
        opError ? h('p', { className: 'cal-reminder-error', role: 'alert' }, opError) : null,
        h('div', { className: 'cal-reminder-actions' },
          h('select', {
            className: 'cal-select cal-select--compact cal-reminder-snooze', value: '', disabled: busy, 'aria-label': '稍后提醒',
            onChange: (event) => {
              const minutes = Number(event.target.value);
              event.target.value = '';
              if (Number.isFinite(minutes) && minutes > 0) snooze(rem.rid, minutes);
            },
          },
            h('option', { value: '' }, '稍后提醒…'),
            h('option', { value: '5' }, '5 分钟后'),
            h('option', { value: '10' }, '10 分钟后'),
            h('option', { value: '15' }, '15 分钟后'),
            h('option', { value: '30' }, '30 分钟后'),
            h('option', { value: '60' }, '1 小时后'),
            h('option', { value: '240' }, '4 小时后'),
            h('option', { value: '1440' }, '明天')),
          h('button', { type: 'button', className: 'cal-btn cal-btn--primary cal-btn--small', disabled: busy, onClick: () => view(rem) },
            h('span', null, '查看日程')))
      );
    }));
}

function calConsumePendingReminder() {
  const reminder = calPendingOpenReminder;
  calPendingOpenReminder = null;
  return reminder;
}
