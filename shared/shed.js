// Tool registry and the shared header. To add a tool: create /<id>/index.html, add it here.

export const tools = [
  {
    id: 'decomposer',
    title: 'Decomposer',
    subtitle: 'Break text into code points',
    icon: 'é',
  },
];

const chevron = `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4L6 8L10 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const check = `<svg class="tool-check" width="12" height="10" viewBox="-1 -1 12 10" aria-hidden="true"><path d="M0 4L3.5 7.5L10 0" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export function escape(s) {
  return s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

export function toolItem(tool, current) {
  return `<a class="tool-item" href="/${tool.id}"${current ? ' aria-current="page"' : ''} role="menuitem">
    <span class="tool-icon" aria-hidden="true">${escape(tool.icon)}</span>
    <span class="tool-text">
      <span class="tool-title">${escape(tool.title)}</span>
      <span class="tool-subtitle">${escape(tool.subtitle)}</span>
    </span>
    ${current ? check : ''}
  </a>`;
}

// <header class="crumbs" data-tool="<id>"></header>, or data-tool="" on the index page
function renderHeader(header) {
  const tool = tools.find(t => t.id === header.dataset.tool);
  if (!tool) {
    header.innerHTML = `<span class="crumbs-root" aria-current="page">Tools</span>`;
    return;
  }

  header.innerHTML = `
    <a class="crumbs-root" href="/">Tools</a>
    <span class="crumbs-sep" aria-hidden="true">/</span>
    <div class="switcher">
      <button class="switcher-button" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="tool-menu">
        ${escape(tool.title)}${chevron}
      </button>
      <div class="menu" id="tool-menu" role="menu" hidden>
        ${tools.map(t => toolItem(t, t === tool)).join('')}
        <div class="menu-divider" role="separator"></div>
        <div class="menu-soon">More tools coming</div>
      </div>
    </div>`;

  const switcher = header.querySelector('.switcher');
  const button = header.querySelector('.switcher-button');
  const menu = header.querySelector('.menu');
  const items = () => [...menu.querySelectorAll('.tool-item')];

  const setOpen = (open, focus) => {
    menu.hidden = !open;
    button.setAttribute('aria-expanded', open);
    if (open && focus) (menu.querySelector('[aria-current]') ?? items()[0])?.focus();
    if (!open && focus) button.focus();
  };

  button.addEventListener('click', e => setOpen(menu.hidden, e.detail === 0));
  button.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true, true); }
  });
  menu.addEventListener('keydown', e => {
    const list = items();
    const i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !menu.hidden) setOpen(false, switcher.contains(document.activeElement));
  });
  document.addEventListener('pointerdown', e => {
    if (!menu.hidden && !switcher.contains(e.target)) setOpen(false, false);
  });
  switcher.addEventListener('focusout', e => {
    if (!menu.hidden && !switcher.contains(e.relatedTarget)) setOpen(false, false);
  });
}

document.querySelectorAll('header.crumbs[data-tool]').forEach(renderHeader);
