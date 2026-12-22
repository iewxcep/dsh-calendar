// Minimal inline stroke icons (24px grid, currentColor). Keeping them inline
// avoids an icon-font or image dependency and lets them follow the DSH theme.

const CAL_ICON_SHAPES = {
  calendar: [['rect', { x: 3, y: 5, width: 18, height: 16, rx: 3 }], ['path', { d: 'M8 3v4M16 3v4M3 10h18' }], ['path', { d: 'M8 14h2M14 14h2M8 17.5h2' }]],
  calendarPlus: [['rect', { x: 3, y: 5, width: 18, height: 16, rx: 3 }], ['path', { d: 'M8 3v4M16 3v4M3 10h18M12 13v5M9.5 15.5h5' }]],
  chevronLeft: [['path', { d: 'M15 5l-7 7 7 7' }]],
  chevronRight: [['path', { d: 'M9 5l7 7-7 7' }]],
  chevronDown: [['path', { d: 'M6 9l6 6 6-6' }]],
  plus: [['path', { d: 'M12 5v14M5 12h14' }]],
  search: [['circle', { cx: 11, cy: 11, r: 7 }], ['path', { d: 'M20 20l-4-4' }]],
  sliders: [['path', { d: 'M4 7h9M17 7h3M4 17h3M11 17h9' }], ['circle', { cx: 15, cy: 7, r: 2 }], ['circle', { cx: 9, cy: 17, r: 2 }]],
  upload: [['path', { d: 'M12 16V4M7 9l5-5 5 5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3' }]],
  download: [['path', { d: 'M12 4v12M7 11l5 5 5-5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2' }]],
  grid: [['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2.5 }], ['path', { d: 'M3 10h18M3 15h18M9 4v16M15 4v16' }]],
  columns: [['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2.5 }], ['path', { d: 'M3 9h18M9 4v16M15 4v16' }]],
  list: [['path', { d: 'M8 6h12M8 12h12M8 18h12' }], ['circle', { cx: 4, cy: 6, r: 1, fill: 'currentColor', stroke: 'none' }], ['circle', { cx: 4, cy: 12, r: 1, fill: 'currentColor', stroke: 'none' }], ['circle', { cx: 4, cy: 18, r: 1, fill: 'currentColor', stroke: 'none' }]],
  clock: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M12 7v5l3.5 2' }]],
  mapPin: [['path', { d: 'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0z' }], ['circle', { cx: 12, cy: 10, r: 2.5 }]],
  bell: [['path', { d: 'M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16zM10 20a2.2 2.2 0 0 0 4 0' }]],
  repeat: [['path', { d: 'M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4' }]],
  trash: [['path', { d: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5' }]],
  x: [['path', { d: 'M6 6l12 12M18 6L6 18' }]],
  edit: [['path', { d: 'M4 20l4.5-1 10-10a2.2 2.2 0 0 0-3.1-3.1l-10 10L4 20zM14 7l3 3' }]],
  check: [['path', { d: 'M5 12.5l4.5 4.5L19 7' }]],
  more: [['circle', { cx: 5, cy: 12, r: 1.4, fill: 'currentColor', stroke: 'none' }], ['circle', { cx: 12, cy: 12, r: 1.4, fill: 'currentColor', stroke: 'none' }], ['circle', { cx: 19, cy: 12, r: 1.4, fill: 'currentColor', stroke: 'none' }]],
  refresh: [['path', { d: 'M20 11a8 8 0 0 0-14-5L4 8M4 4v4h4M4 13a8 8 0 0 0 14 5l2-2M20 20v-4h-4' }]],
  alert: [['path', { d: 'M12 3l10 18H2L12 3zM12 10v5M12 18h.01' }]],
  arrowRight: [['path', { d: 'M5 12h14M13 6l6 6-6 6' }]],
  info: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M12 11v6M12 7.5h.01' }]],
  link: [['path', { d: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1' }]],
  sun: [['circle', { cx: 12, cy: 12, r: 4 }], ['path', { d: 'M12 2v2M12 20v2M4.9 4.9l1.5 1.5M17.6 17.6l1.5 1.5M2 12h2M20 12h2M4.9 19.1l1.5-1.5M17.6 6.4l1.5-1.5' }]],
  copy: [['rect', { x: 9, y: 9, width: 11, height: 11, rx: 2 }], ['path', { d: 'M5 15V6a2 2 0 0 1 2-2h9' }]],
  star: [['path', { d: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 17l-5.2 2.6 1-5.8L3.5 9.7l5.9-.9L12 3.5z' }]],
};

function CalIcon({ name, size = 18, className = '', title }) {
  const shapes = CAL_ICON_SHAPES[name] || CAL_ICON_SHAPES.info;
  const props = {
    className: `cal-icon ${className}`.trim(),
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round',
    strokeLinejoin: 'round', 'aria-hidden': title ? undefined : 'true',
    role: title ? 'img' : undefined,
  };
  return React.createElement(
    'svg', props,
    ...(title ? [React.createElement('title', { key: 't' }, title)] : []),
    ...shapes.map(([tag, attrs], i) => React.createElement(tag, { key: i, ...attrs })),
  );
}

// Navigation glyph for DSH's left sidebar. It follows the same 16-unit grid,
// 1px non-scaling stroke and currentColor inheritance as the host's product
// icons (for example the clock used by 自动化任务), so the two rows read as
// siblings instead of putting a colored app badge in the shell's icon rail.
function CalNavIcon({ size = 16 } = {}) {
  const stroke = { vectorEffect: 'non-scaling-stroke' };
  return React.createElement(
    'svg', {
      className: 'cal-nav-icon', width: size, height: size, viewBox: '0 0 16 16',
      fill: 'none', stroke: 'currentColor', strokeWidth: 1, strokeLinecap: 'round',
      strokeLinejoin: 'round', 'aria-hidden': 'true',
    },
    React.createElement('rect', { x: 2, y: 2.75, width: 12, height: 11.25, rx: 2.1, ...stroke }),
    React.createElement('path', { d: 'M2 6.4h12M5.25 1.5v2.6M10.75 1.5v2.6', ...stroke }),
  );
}
