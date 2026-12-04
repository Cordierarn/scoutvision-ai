/**
 * Tessera - script des pages publiques (site.html)
 *
 * La page est complète sans lui (rendu serveur). Il ajoute seulement :
 * - la bascule de thème (même préférence d'appareil que l'application, theme/theme.ts) ;
 * - la mesure d'audience par l'adaptateur (components/site/analytics.ts), sans fournisseur par défaut : aucun envoi ;
 *   un fournisseur n'est utilisé que si le serveur l'a activé explicitement (balise meta, TESSERA_ANALYTICS).
 * Aucun code ni aucune donnée de l'application n'est importé ici (test de frontière : server/site/site.test.ts).
 */
import './styles/index.css';
import './styles/site.css';
import { currentTheme, subscribeTheme, toggleTheme } from './theme/theme';
import { TRACKED_LINKS, analyticsFromDocument } from './components/site/analytics';

// Muet sans la balise posée par le serveur (TESSERA_ANALYTICS, désactivée par défaut) : aucune requête
const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
const analytics = analyticsFromDocument(document, {
  fetch: (url, init) => fetch(url, init),
  origin: window.location.origin,
  hostname: window.location.hostname,
  optOut: nav.globalPrivacyControl === true || nav.doNotTrack === '1',
});
const path = window.location.pathname;

// ----- Thème : bouton masqué sans script, révélé ici -----
const toggles = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-theme-toggle]'));
const syncToggles = () => {
  const light = currentTheme() === 'light';
  toggles.forEach(b => {
    b.setAttribute('aria-pressed', String(light));
    b.title = light ? 'Passer au thème sombre' : 'Passer au thème clair';
  });
};
toggles.forEach(b => {
  b.hidden = false;
  b.addEventListener('click', () => toggleTheme());
});
syncToggles();
// Changement ici ou dans un autre onglet (application ou site)
subscribeTheme(syncToggles);

// ----- Mesure d'audience (aucun envoi par défaut) -----
analytics.track('marketing_page_view', { path });
if (path === '/pricing') analytics.track('pricing_viewed', { path });
document.addEventListener('click', event => {
  const link = (event.target as Element | null)?.closest?.<HTMLElement>('[data-track]');
  const name = link ? TRACKED_LINKS[link.dataset.track ?? ''] : undefined;
  if (name) analytics.track(name, { path, plan: link?.dataset.plan });
});
