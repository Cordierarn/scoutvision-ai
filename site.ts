/**
 * Tessera - script des pages publiques (site.html)
 *
 * La page est complète sans lui (rendu serveur). Il ajoute seulement :
 * - la bascule de thème (même préférence d'appareil que l'application, theme/theme.ts) ;
 * - la recherche dans les questions fréquentes de la page Démarrer (champ caché sans script) ;
 * - la mesure d'audience par l'adaptateur (components/site/analytics.ts), sans fournisseur par défaut : aucun envoi ;
 *   un fournisseur n'est utilisé que si le serveur l'a activé explicitement (balise meta, TESSERA_ANALYTICS).
 * Aucun code ni aucune donnée de l'application n'est importé ici (test de frontière : server/site/site.test.ts).
 * Feuille de base : styles/index.css compilée avec tailwind.site.config.js (styles/site-base.css).
 */
import './styles/site-base.css';
import './styles/site.css';
import { currentTheme, subscribeTheme, toggleTheme } from './theme/theme';
import { TRACKED_LINKS, analyticsFromDocument } from './components/site/analytics';
import { faqCountText, faqMatches } from './components/site/faqFilter';

// Muet sans la balise posée par le serveur (TESSERA_ANALYTICS, désactivée par défaut) : aucune requête
const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
const analytics = analyticsFromDocument(document, {
  fetch: (url, init) => fetch(url, init),
  origin: window.location.origin,
  hostname: window.location.hostname,
  optOut: nav.globalPrivacyControl === true || nav.doNotTrack === '1',
});
const path = window.location.pathname;

// ----- Thème : bouton affiché par la feuille du site dès que theme/boot.js a posé data-theme (aucun décalage ici) -----
const toggles = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-theme-toggle]'));
const syncToggles = () => {
  const light = currentTheme() === 'light';
  toggles.forEach(b => {
    b.setAttribute('aria-pressed', String(light));
    b.title = light ? 'Passer au thème sombre' : 'Passer au thème clair';
  });
};
toggles.forEach(b => b.addEventListener('click', () => toggleTheme()));
syncToggles();
// Changement ici ou dans un autre onglet (application ou site)
subscribeTheme(syncToggles);

// ----- Recherche dans les questions fréquentes : champ révélé ici, décompte annoncé sans excès -----
const faqSearch = document.querySelector<HTMLElement>('[data-faq-search]');
const faqInput = faqSearch?.querySelector<HTMLInputElement>('input');
if (faqSearch && faqInput) {
  const items = Array.from(document.querySelectorAll<HTMLDetailsElement>('[data-faq-item]'));
  const texts = items.map(d => d.textContent ?? '');
  const count = faqSearch.querySelector<HTMLElement>('[data-faq-count]');
  const empty = document.querySelector<HTMLElement>('[data-faq-empty]');
  let timer: number | undefined;
  faqSearch.hidden = false;
  faqInput.addEventListener('input', () => {
    const query = faqInput.value;
    let shown = 0;
    items.forEach((d, i) => {
      const match = faqMatches(texts[i], query);
      d.hidden = !match;
      if (match) shown++;
    });
    if (empty) empty.hidden = shown > 0;
    // Zone d'état : une annonce quand la saisie se pose, pas à chaque touche
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { if (count) count.textContent = faqCountText(shown, items.length, query); }, 400);
  });
}

// ----- Mesure d'audience (aucun envoi par défaut) -----
analytics.track('marketing_page_view', { path });
if (path === '/pricing') analytics.track('pricing_viewed', { path });
document.addEventListener('click', event => {
  const link = (event.target as Element | null)?.closest?.<HTMLElement>('[data-track]');
  const name = link ? TRACKED_LINKS[link.dataset.track ?? ''] : undefined;
  if (name) analytics.track(name, { path, plan: link?.dataset.plan });
});
