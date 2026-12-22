// 밝게 / 어둡게 / 기기 설정 따라가기. 처음 그릴 때의 색은 public/theme.js 가 먼저 정한다.
import { settings } from './settings.js';

const dark = window.matchMedia('(prefers-color-scheme: dark)');
export const themeChoice = () => settings.get('theme', 'system');
export const currentTheme = () => document.documentElement.dataset.theme || 'light';

function apply() {
  const choice = themeChoice();
  const theme = choice === 'system' ? (dark.matches ? 'dark' : 'light') : choice;
  document.documentElement.dataset.theme = theme;
  const bar = theme === 'dark' ? '#18191d' : '#ffffff';
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.content = bar;
  window.desktop?.setTheme?.({ bar, ink: theme === 'dark' ? '#eceef2' : '#17191f' });
  window.dispatchEvent(new CustomEvent('themechange', { detail: theme }));
}

export function setTheme(choice) {
  settings.set('theme', choice);
  apply();
}

dark.addEventListener('change', apply);
window.addEventListener('storage', (e) => (e.key === 'dv-theme' || e.key === null) && apply()); // 다른 창에서 바꾼 경우
apply();
