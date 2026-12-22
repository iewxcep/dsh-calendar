// Client plugin entry: registers the calendar page, sidebar icon and reminder
// overlay, and injects the static stylesheet.

function CalendarNavIcon({ size } = {}) {
  return h(CalNavIcon, { size: size || 16 });
}

function applyCalendarClient(ctx) {
  const STYLE_ID = 'dsh-calendar-styles';
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => {
      if (typeof document === 'undefined') return undefined;
      let style = document.getElementById(STYLE_ID);
      const created = !style;
      if (!style) {
        style = document.createElement('style');
        style.id = STYLE_ID;
        style.setAttribute('data-dsh-calendar', '');
        (document.head || document.documentElement).appendChild(style);
      }
      style.textContent = CAL_STYLES;
      return () => { if (created && style && style.parentNode) style.parentNode.removeChild(style); };
    }, 'dsh-calendar: styles');
  } else if (typeof document !== 'undefined' && !document.getElementById(STYLE_ID)) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CAL_STYLES;
    (document.head || document.documentElement).appendChild(style);
  }

  const slots = ctx.slots;
  slots.inject('sidebar.panellist', () => slots.register({
    name: 'sidebar.panellist', id: CAL_PANEL_ID, order: 12, label: () => '日历',
  }, CalendarNavIcon));

  slots.inject('main', () => slots.register({
    name: 'main', key: CAL_PANEL_ID,
    inject: () => ({ connection: ctx.connection, layout: ctx.layout }),
  }, CalendarApp));

  slots.inject('shell.overlay', () => slots.register({
    name: 'shell.overlay', id: 'dsh-calendar.reminders',
    inject: () => ({ connection: ctx.connection, layout: ctx.layout }),
  }, ReminderOverlay));
}

return {
  inject: ['slots', 'connection', 'layout'],
  apply(ctx) { applyCalendarClient(ctx); },
};
