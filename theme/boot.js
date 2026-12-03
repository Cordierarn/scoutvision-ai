/* Généré par brand/scripts/build.ts depuis tokens/tessera.tokens.json. Ne pas modifier à la main.
 * Pose le thème enregistré sur <html> avant le premier rendu : script classique, bloquant, de même origine
 * (la politique de sécurité interdit les scripts en ligne). Sans préférence valide : thème sombre. */
(function () {
  var theme = 'dark';
  try {
    var saved = window.localStorage.getItem('tessera.theme');
    if (saved === 'dark' || saved === 'light') theme = saved;
  } catch (e) { /* stockage refusé : thème par défaut */ }
  document.documentElement.setAttribute('data-theme', theme);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', {"dark":"#121416","light":"#F4F2ED"}[theme]);
})();
