// 발표 보기: 한 쪽씩 화면 가득
const $ = (id) => document.getElementById(id);

export function createShow({ getPage, goToPage }) {
  const root = $('show');
  const stage = $('show-stage');
  const count = $('show-count');
  let viewer = null;
  let order = [];
  let at = 0;
  let seq = 0;
  let idle = 0;
  let ended = false;
  const drawn = new Map(); // 쪽 → Promise<그림>

  const available = () => !!(viewer?.draw && viewer.pageSize && viewer.pageCount > 0);

  function fitted(page) {
    const { w, h } = viewer.pageSize(page);
    const k = Math.min(window.innerWidth / w, window.innerHeight / h);
    return { w: w * k, h: h * k };
  }

  function picture(page) {
    if (!drawn.has(page)) {
      const { w } = fitted(page);
      const work = viewer.draw(page, Math.round(w * Math.min(2, window.devicePixelRatio || 1)));
      work.catch(() => drawn.delete(page));
      drawn.set(page, work);
    }
    return drawn.get(page);
  }

  async function render() {
    const mine = ++seq;
    ended = false;
    const page = order[at];
    count.textContent = `${at + 1} / ${order.length}`;
    $('show-prev').disabled = at === 0;
    let el;
    try {
      el = await picture(page);
    } catch (err) {
      console.warn(err);
      el = document.createElement('p');
      el.textContent = '이 쪽은 표시하지 못했어요.';
    }
    if (mine !== seq || root.hidden) return;
    const { w, h } = fitted(page);
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    stage.replaceChildren(el);
    // 다음 쪽을 미리 그려 두고, 멀어진 것은 비운다
    for (const p of [...drawn.keys()]) if (Math.abs(order.indexOf(p) - at) > 2) drawn.delete(p);
    if (at + 1 < order.length) picture(order[at + 1]).catch(() => {});
  }

  function step(dir) {
    if (ended && dir > 0) return close();
    if (ended) return render();
    const next = at + dir;
    if (next < 0) return;
    if (next >= order.length) {
      // 파워포인트처럼 끝난 것을 알리고, 한 번 더 누르면 닫는다
      ended = true;
      seq++;
      const end = document.createElement('p');
      end.className = 'show-end';
      end.textContent = '끝났어요. 한 번 더 누르면 닫혀요.';
      stage.replaceChildren(end);
      return;
    }
    at = next;
    render();
  }

  function wake() {
    root.classList.remove('idle');
    clearTimeout(idle);
    idle = setTimeout(() => root.classList.add('idle'), 2200);
  }

  function open() {
    if (!available() || !root.hidden) return false;
    order = Array.from({ length: viewer.pageCount }, (_, i) => i).filter((i) => !viewer.isHidden?.(i));
    if (!order.length) order = [0];
    const page = getPage();
    at = Math.max(0, order.findIndex((p) => p >= page));
    root.hidden = false;
    drawn.clear();
    wake();
    // 안드로이드 앱 안의 웹 화면은 전체 화면 요청을 곧바로 되돌려 발표가 저절로 닫힌다. 어차피 앱이 화면을 다 쓰고 있다
    if (!window.Capacitor?.isNativePlatform?.()) document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
    render();
    return true;
  }

  function close() {
    if (root.hidden) return false;
    root.hidden = true;
    seq++;
    clearTimeout(idle);
    stage.replaceChildren();
    drawn.clear();
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    goToPage(order[at]);
    return true;
  }

  // Esc 로 전체 화면이 풀리면 발표도 끝낸다
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && !root.hidden) close();
  });
  window.addEventListener('resize', () => {
    if (root.hidden) return;
    drawn.clear();
    if (!ended) render();
  });
  root.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') wake();
  });
  root.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    step(-1);
  });
  let down = null;
  root.addEventListener('pointerdown', (e) => {
    down = e.target.closest('.show-bar') || e.button !== 0 ? null : { x: e.clientX, y: e.clientY };
  });
  root.addEventListener('pointerup', (e) => {
    if (!down) return;
    const dx = e.clientX - down.x;
    down = null;
    if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
    else if (e.pointerType === 'mouse') step(1);
    else {
      // 손가락: 왼쪽 1/3 은 이전, 나머지는 다음
      wake();
      step(e.clientX < window.innerWidth / 3 ? -1 : 1);
    }
  });
  $('show-prev').addEventListener('click', () => step(-1));
  $('show-next').addEventListener('click', () => step(1));
  $('show-close').addEventListener('click', close);

  return {
    available,
    open,
    close,
    get isOpen() {
      return !root.hidden;
    },
    attach(v) {
      close();
      viewer = v;
    },
    key(e) {
      if (/^(Enter| )$/.test(e.key) && e.target.closest?.('.show-bar button')) return; // 단추를 누른 것
      if (/^(ArrowRight|ArrowDown|PageDown|Enter| |n|N)$/.test(e.key)) step(1);
      else if (/^(ArrowLeft|ArrowUp|PageUp|Backspace|p|P)$/.test(e.key)) step(-1);
      else if (e.key === 'Home') {
        at = 0;
        render();
      } else if (e.key === 'End') {
        at = order.length - 1;
        render();
      } else if (e.key === 'Escape') close();
      else if (e.key !== 'F5') return; // F5 는 새로고침되지 않게 막기만 한다
      e.preventDefault();
    },
  };
}
