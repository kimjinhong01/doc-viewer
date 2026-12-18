// 기기에 남겨 두는 작은 설정들 (저장소를 쓸 수 없는 환경에서도 앱은 그대로 동작한다)
export const settings = {
  get(key, fallback = null) {
    try {
      return JSON.parse(localStorage.getItem(`dv-${key}`)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      if (value === null) localStorage.removeItem(`dv-${key}`);
      else localStorage.setItem(`dv-${key}`, JSON.stringify(value));
    } catch {}
  },
};

/* 보던 위치 */
const MAX_PLACES = 200;
export const places = {
  get: (key) => settings.get('places', {})[key]?.at ?? null,
  set(key, at) {
    if (!settings.get('remember', true)) return;
    const all = settings.get('places', {});
    if (at) all[key] = { at, time: Date.now() };
    else delete all[key];
    const keys = Object.keys(all);
    if (keys.length > MAX_PLACES) {
      keys.sort((a, b) => all[a].time - all[b].time);
      for (const k of keys.slice(0, keys.length - MAX_PLACES)) delete all[k];
    }
    settings.set('places', all);
  },
  clear: () => settings.set('places', null),
};
