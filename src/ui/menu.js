// 더 보기(⋮) 메뉴. 열 때마다 지금 문서에 맞는 항목으로 만든다.
export function createMenu({ button, items }) {
  const menu = document.getElementById('menu');
  let back = null;
  let from = null; // 닫을 때 돌아갈 자리

  const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}" /></svg>`;

  function close() {
    if (menu.hidden) return false;
    menu.hidden = true;
    back?.remove();
    back = null;
    button.setAttribute('aria-expanded', 'false');
    if (menu.contains(document.activeElement) || document.activeElement === document.body) (from?.isConnected ? from : button).focus({ preventScroll: true });
    return true;
  }

  function open() {
    const again = menu.hidden ? -1 : [...menu.querySelectorAll('button')].indexOf(document.activeElement);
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
          b.setAttribute('role', 'on' in c ? 'menuitemradio' : 'menuitem');
          if ('on' in c) b.setAttribute('aria-checked', String(c.on));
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
      b.addEventListener('click', (e) => {
        close();
        // 마우스로 골랐으면 문서로 돌아간다. 단추에 남으면 빈칸을 눌렀을 때 메뉴가 다시 열린다
        if (e.detail > 0 && document.getElementById('welcome').hidden) document.getElementById('viewport').focus({ preventScroll: true });
        item.run();
      });
      menu.append(b);
    }
    if (menu.lastElementChild?.localName === 'hr') menu.lastElementChild.remove();
    if (!menu.hidden) {
      menu.querySelectorAll('button')[Math.max(0, again)]?.focus({ preventScroll: true }); // 고른 자리를 그대로 지킨다
      return;
    }
    from = document.activeElement;
    back = document.createElement('div');
    back.className = 'menu-back';
    back.addEventListener('click', close);
    menu.before(back);
    menu.hidden = false;
    menu.scrollTop = 0;
    button.setAttribute('aria-expanded', 'true');
    menu.querySelector('button')?.focus({ preventScroll: true });
  }

  button.addEventListener('click', () => (menu.hidden ? open() : close()));
  menu.addEventListener('keydown', (e) => {
    const all = [...menu.querySelectorAll('button')];
    const i = all.indexOf(document.activeElement);
    if (e.key === 'Tab') {
      close();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') all[(i + 1) % all.length].focus();
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') all[(i - 1 + all.length) % all.length].focus();
    else if (e.key === 'Home') all[0].focus();
    else if (e.key === 'End') all.at(-1).focus();
    else if (e.key === 'Escape') close();
    else return;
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
