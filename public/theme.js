// 첫 화면이 그려지기 전에 밝은/어두운 색을 정해 번쩍임을 막는다.
(function () {
  var choice = null;
  try { choice = JSON.parse(localStorage.getItem('dv-theme')); } catch (e) {}
  var dark = choice === 'dark' || (choice !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  if (window.desktop) document.documentElement.classList.add('desktop');
})();
