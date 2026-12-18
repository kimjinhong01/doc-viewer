// 더 보기(⋮) 메뉴. 열 때마다 지금 문서에 맞는 항목으로 만든다.
export function createMenu({ button, items }) {
  const menu = document.getElementById('menu');
  let back = null;

  const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}" /></svg>`;

  function close() {
    if (menu.hidden) return false;
    menu.hidden = true;
    back?.remove();
    back = null;
    button.setAttribute('aria-expanded', 'false');
    return true;
  }

  function open() {
    menu.replaceChildren();
    for (const item of items()) {
      if (!item) continue;
      if (item === '-') {
        if (menu.lastElementChild && menu.lastElementChild.localName !== 'hr') menu.append(document.createElement('hr'));
        continue;
      }
      if (item.choices) {
        const row = document.createElement('div');
        row.className = 'row';
        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', item.label);
        const label = document.createElement('span');
        label.textContent = item.label;
        row.append(label);
        for (const c of item.choices) {
          const b = document.createElement('button');
          if (c.icon) b.innerHTML = icon(c.icon);
          else b.textContent = c.label;
          b.setAttribute('aria-label', c.label);
          if ('on' in c) b.setAttribute('aria-pressed', String(c.on));
          b.addEventListener('click', () => {
            c.run();
            open(); // 여러 번 누를 수 있는 항목이라 닫지 않는다
          });
          row.append(b);
        }
        menu.append(row);
        continue;
      }
      const b = document.createElement('button');
      b.setAttribute('role', 'menuitem');
      b.innerHTML = icon(item.icon);
      const label = document.createElement('span');
      label.textContent = item.label;
      b.append(label);
      if (item.key) {
        const key = document.createElement('span');
        key.className = 'key';
        key.textContent = item.key;
        b.append(key);
      }
      b.addEventListener('click', () => {
        close();
        item.run();
      });
      menu.append(b);
    }
    if (menu.lastElementChild?.localName === 'hr') menu.lastElementChild.remove();
    if (!menu.hidden) return;
    back = document.createElement('div');
    back.className = 'menu-back';
    back.addEventListener('click', close);
    menu.before(back);
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    menu.querySelector('button')?.focus({ preventScroll: true });
  }

  button.addEventListener('click', () => (menu.hidden ? open() : close()));
  menu.addEventListener('keydown', (e) => {
    const all = [...menu.querySelectorAll('button')];
    const i = all.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') all[(i + 1) % all.length].focus();
    else if (e.key === 'ArrowUp') all[(i - 1 + all.length) % all.length].focus();
    else if (e.key === 'Escape') {
      close();
      button.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });
  return {
    close,
    get isOpen() {
      return !menu.hidden;
    },
  };
}
