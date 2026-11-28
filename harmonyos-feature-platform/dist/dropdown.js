// 自定义下拉菜单：在控件下方展开（macOS 原生菜单会覆盖控件本身）。
// 仅拦截鼠标点击；键盘用户保留原生 select 行为（无障碍不受影响）。
// 委托实现：全站所有 select 自动生效，渲染替换 DOM 后无需重新绑定。
export function menuItems(select) {
  return [...select.options].map((option) => ({
    value: option.value,
    label: option.textContent,
    selected: option.selected,
  }));
}

let openMenu = null;
const cleanup = [];

function closeMenu() {
  for (const off of cleanup.splice(0)) off();
  openMenu?.remove();
  openMenu = null;
}

function openSelectMenu(select, doc) {
  const rect = select.getBoundingClientRect();
  // 无布局信息（测试环境或隐藏状态）时回退原生行为。
  if (!rect || (!rect.width && !rect.height)) return;
  closeMenu();
  const menu = doc.createElement('div');
  menu.className = 'select-menu';
  menu.setAttribute('role', 'listbox');
  for (const item of menuItems(select)) {
    const row = doc.createElement('div');
    row.className = 'select-menu-item' + (item.selected ? ' selected' : '');
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(item.selected));
    row.textContent = item.label;
    row.addEventListener('click', () => {
      select.value = item.value;
      closeMenu();
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    menu.appendChild(row);
  }
  // 弹层挂在 dialog 内（保持 top-layer 层级），否则挂 body。
  const host = select.closest('dialog') || doc.body;
  host.appendChild(menu);
  const below = rect.bottom + 6;
  const style = {
    position: 'fixed',
    left: rect.left + 'px',
    minWidth: rect.width + 'px',
    maxHeight: 'min(260px, 60vh)',
  };
  Object.assign(menu.style, style);
  const overflowBottom = below + menu.offsetHeight > doc.documentElement.clientHeight;
  const above = rect.top - menu.offsetHeight - 6;
  menu.style.top = (overflowBottom && above >= 8 ? above : below) + 'px';
  openMenu = menu;
  const onKey = (e) => {
    if (e.key === 'Escape') {
      closeMenu();
      select.focus();
    }
  };
  const onScrollOrResize = (event) => {
    // The capture listener also sees scrolling inside the option list.
    // Keep that list open; only scrolling its surroundings invalidates its position.
    if (event.type === 'scroll' && menu.contains(event.target)) return;
    closeMenu();
  };
  doc.addEventListener('keydown', onKey);
  doc.addEventListener('scroll', onScrollOrResize, true);
  window.addEventListener('resize', onScrollOrResize);
  cleanup.push(
    () => doc.removeEventListener('keydown', onKey),
    () => doc.removeEventListener('scroll', onScrollOrResize, true),
    () => window.removeEventListener('resize', onScrollOrResize),
  );
}

export function installDropdown(doc = document) {
  doc.addEventListener('mousedown', (e) => {
    const select = e.target.closest('select');
    if (select) {
      e.preventDefault(); // 阻止原生菜单，改为下方自绘菜单
      if (openMenu?.contains(e.target)) return;
      openSelectMenu(select, doc);
    } else if (!e.target.closest('.select-menu')) closeMenu();
  });
}
