(function () {
  try {
    var pref = localStorage.getItem('iraq_med_theme_preference') || 'system';
    var isDark =
      pref === 'dark' ||
      (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (isDark) {
      document.documentElement.classList.add('dark');
      document.documentElement.style.colorScheme = 'dark';
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', '#061014');
    }
  } catch (e) {}
})();
