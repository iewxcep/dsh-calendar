// Shared small UI pieces: spinner, modal shell and toast strip.

function CalSpinner({ label = '正在加载…', small = false }) {
  return h('span', { className: `cal-spinner-wrap${small ? ' is-small' : ''}`, role: 'status', 'aria-live': 'polite' },
    h('span', { className: 'cal-spinner', 'aria-hidden': 'true' }),
    label ? h('span', { className: 'cal-spinner-label' }, label) : null);
}

function CalModal({ title, subtitle, icon = 'calendar', onClose, children, footer, size = 'md', busy = false, tone }) {
  React.useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape' && !busy) {
        event.stopPropagation();
        if (onClose) onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [busy, onClose]);

  return h('div', {
    className: 'cal-modal-layer', role: 'presentation',
    onMouseDown: (event) => { if (event.target === event.currentTarget && !busy && onClose) onClose(); },
  },
    h('div', { className: `cal-modal cal-modal--${size}${tone ? ` cal-modal--${tone}` : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'cal-modal-title' },
      h('header', { className: 'cal-modal-head' },
        h('span', { className: 'cal-modal-mark' }, h(CalIcon, { name: icon, size: 22 })),
        h('div', { className: 'cal-modal-titles' },
          h('h2', { id: 'cal-modal-title', className: 'cal-modal-title' }, title),
          subtitle ? h('p', { className: 'cal-modal-subtitle' }, subtitle) : null),
        h('button', {
          type: 'button', className: 'cal-icon-btn cal-modal-close', 'aria-label': '关闭', title: '关闭',
          disabled: busy, onClick: () => { if (!busy && onClose) onClose(); },
        }, h(CalIcon, { name: 'x', size: 20 }))),
      h('div', { className: 'cal-modal-body' }, children),
      footer ? h('footer', { className: 'cal-modal-foot' }, footer) : null));
}

function CalToast({ toast, onDismiss }) {
  const sticky = Boolean(toast && toast.sticky);
  const id = toast && toast.id;
  React.useEffect(() => {
    if (!toast || sticky) return undefined;
    const timer = setTimeout(() => { if (onDismiss) onDismiss(); }, toast.type === 'error' ? 6000 : 3200);
    return () => clearTimeout(timer);
  }, [id, sticky, toast && toast.type]);
  if (!toast) return null;
  const icon = toast.type === 'error' ? 'alert' : toast.type === 'success' ? 'check' : 'info';
  return h('div', { className: `cal-toast cal-toast--${toast.type || 'info'}`, role: toast.type === 'error' ? 'alert' : 'status' },
    h('span', { className: 'cal-toast-icon' }, h(CalIcon, { name: icon, size: 17 })),
    h('span', { className: 'cal-toast-text' }, toast.message || ''),
    h('button', { type: 'button', className: 'cal-toast-close', 'aria-label': '关闭提示', onClick: onDismiss }, h(CalIcon, { name: 'x', size: 15 })));
}

function CalField({ label, hint, children, className = '', error }) {
  return h('div', { className: `cal-field ${className}`.trim() },
    h('div', { className: 'cal-field-label-row' },
      h('label', { className: 'cal-field-label' }, label),
      hint ? h('span', { className: 'cal-field-hint' }, hint) : null),
    children,
    error ? h('p', { className: 'cal-field-error', role: 'alert' }, error) : null);
}

function CalEmpty({ icon = 'calendar', title, text, children }) {
  return h('div', { className: 'cal-empty' },
    h('span', { className: 'cal-empty-icon' }, h(CalIcon, { name: icon, size: 26 })),
    h('p', { className: 'cal-empty-title' }, title),
    text ? h('p', { className: 'cal-empty-text' }, text) : null,
    children || null);
}
