/**
 * Tessera - script des pages publiques (site.html)
 *
 * La page est complète sans lui (rendu serveur). Il ajoute seulement :
 * - la mise en page complète après le premier affichage (rendu différé de styles/site.css), tout de suite quand le
 *   navigateur restaure une position ;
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

// ----- Rendu différé (content-visibility, styles/site.css) : pour le premier affichage seulement -----
// Un bloc encore sauté est retiré de l'arbre d'accessibilité par Chromium (titres et liens absents des lecteurs d'écran) :
// après le chargement, les blocs sont mis en page un par image (aucune tâche longue ; d'un coup, 96 à 114 ms sous CPU ×4
// sur l'accueil). Tous et tout de suite quand le navigateur restaure une position (rechargement, retour sans cache) : avec
// les hauteurs réservées, elle tomberait ailleurs ; le module s'exécute avant qu'elle ne soit appliquée (vérifié dans
// Chromium). Mêmes sélecteurs que les règles de styles/site.css (test : components/site/marketing.test.tsx). La bascule de
// thème au pointeur les remet en rendu différé le temps du changement (plus bas).
const DEFERRED_BLOCKS = '.site-hero-home ~ .site-section, .site-narr-step, .site-stage:nth-child(n+2), .site-features-list ~ .site-section';
const deferred = Array.from(document.querySelectorAll<HTMLElement>(DEFERRED_BLOCKS));
const show = (block: HTMLElement) => { block.style.contentVisibility = 'visible'; };
const showOneByOne = () => {
  const queue = [...deferred];
  const next = () => { const block = queue.shift(); if (block) { show(block); requestAnimationFrame(next); } };
  requestAnimationFrame(() => requestAnimationFrame(next));
};
const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
if (navigation?.type === 'reload' || navigation?.type === 'back_forward') deferred.forEach(show);
else if (document.readyState === 'complete') showOneByOne();
else window.addEventListener('load', showOneByOne, { once: true });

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
// Au pointeur, les blocs repassent en rendu différé le temps du changement : seul ce qui est près de la fenêtre change de
// style dans l'image qui suit le clic, le reste est remis en page un bloc par image (environ 0,2 s sur l'accueil). Sous
// CPU ×4, bascule de l'accueil en 64 ms au lieu de 104 (56 avant la phase 5D-R), sans tâche longue ensuite. Au clavier
// et par une aide technique qui n'émule pas de pointeur (clic de detail 0), rien n'est différé : l'arbre
// d'accessibilité reste complet
toggles.forEach(b => b.addEventListener('click', event => {
  if (event.detail > 0 && deferred.length) { deferred.forEach(block => { block.style.contentVisibility = ''; }); toggleTheme(); showOneByOne(); }
  else toggleTheme();
}));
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
