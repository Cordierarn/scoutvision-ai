/** Navigation selon le rôle : tout autre rôle que le propriétaire ne voit ni Pronostics ni Laboratoire (comptes fictifs) */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import Layout from './Layout';
import { AuthContext, Role } from '../services/authService';

const render = (role: Role) => renderToStaticMarkup(
  <AuthContext.Provider value={{ user: 'invite', open: false, role, provider: 'legacy', storageNamespace: 'l-fictif', entitlements: null }}>
    <Layout onNavigate={() => {}} currentView="TEAM_ANALYSIS" hasData><div /></Layout>
  </AuthContext.Provider>,
);
// Libellés des entrées de navigation, dans l'ordre (le nom accessible vient du libellé, plus d'infobulle native)
const navTitles = (html: string) => [...html.matchAll(/<span class="[^"]*" data-nav-label="">([^<]+)<\/span>/g)].map(m => m[1].replace(/&#x27;/g, '\''));

describe('Layout : entrées de navigation selon le rôle', () => {
  it.each(['pro', 'member'] as const)('compte %s : ni Pronostics ni Laboratoire, toutes les autres entrées', role => {
    const html = render(role);
    const titles = navTitles(html);
    expect(titles).not.toContain('Pronostics');
    expect(titles).not.toContain('Laboratoire');
    for (const t of ['Base joueurs', 'Chasseur de pépites', 'Comparaison', 'Joueurs similaires', 'Liste de suivi', 'Analyse d\'équipe', 'Recrutement', 'Rapports de scouting']) {
      expect(titles).toContain(t);
    }
    expect(html).not.toContain('Pronostics');
    expect(html).not.toContain('Laboratoire');
  });

  it('propriétaire : Pronostics et Laboratoire présents, rendu identique pour le reste', () => {
    const owner = render('owner');
    expect(navTitles(owner)).toContain('Pronostics');
    expect(navTitles(owner)).toContain('Laboratoire');
    const withoutOwnerOnly = navTitles(owner).filter(t => t !== 'Pronostics' && t !== 'Laboratoire');
    expect(navTitles(render('pro'))).toEqual(withoutOwnerOnly);
    expect(navTitles(render('member'))).toEqual(withoutOwnerOnly);
  });
});

/* ---- Coque Tessera (phase 5C.2) : marque, repères, états de la barre latérale, tiroir, compte ---- */
import { afterEach, vi } from 'vitest';
import { NavDrawer } from './shell/NavDrawer';
import { accountStatus, ShellNav } from './shell/ShellNav';
import { AccountMenu } from './shell/AccountMenu';
import { visibleGroups } from './shell/navigation';
import { SIDEBAR_KEY } from './shell/shellState';
import { setStorageNamespace } from '../services/userStorage';
import type { SessionState } from '../services/authService';
import type { ClientEntitlements } from '../services/entitlements';

const entitlements = (plan: 'free' | 'pro'): ClientEntitlements => ({
  // Pro : Recrutement compris (comme le catalogue) ; Free : aucune fonction, Recrutement verrouillé
  plan, label: plan === 'pro' ? 'Pro' : 'Free', features: plan === 'pro' ? { 'recruitment.use': true } : {}, data: { seasons: null, competitions: null }, quotas: null,
  upgrade: plan === 'pro' ? { eligible: false, plan: null, label: null } : { eligible: true, plan: 'pro', label: 'Pro' }, pending: [],
});
const session = (over: Partial<SessionState> = {}): SessionState => ({ user: 'camille', open: false, role: 'member', provider: 'supabase', storageNamespace: 's-fictif', entitlements: entitlements('free'), ...over });
const renderShell = (over: Partial<SessionState> = {}, view = 'TEAM_ANALYSIS') => renderToStaticMarkup(
  <AuthContext.Provider value={session(over)}>
    <Layout onNavigate={() => {}} currentView={view} hasData globalSeason="All" setGlobalSeason={() => {}} seasonOptions={['All']}><p>contenu</p></Layout>
  </AuthContext.Provider>,
);
const count = (html: string, needle: string) => html.split(needle).length - 1;
const tag = (html: string, pattern: RegExp) => html.match(pattern)?.[0] ?? '';

describe('Coque : marque et repères', () => {
  const html = renderShell();

  it('phase 5F : la navigation cite la source des données football', () => {
    expect(html).toContain('data-shell="attribution"');
    expect(html).toContain('Données football : PitchAPI');
  });

  it('la marque affichée est Tessera (logo validé), plus aucune mention ScoutVision', () => {
    expect(html).toContain('data-logo="horizontal"');
    expect(html).toContain('aria-label="Tessera"');
    expect(html).not.toMatch(/ScoutVision|Scout<span/);
  });

  it('repères : une navigation principale, un fil d\'Ariane, un en-tête, un contenu principal, un lien d\'évitement', () => {
    expect(count(html, 'aria-label="Navigation principale"')).toBe(1);
    expect(count(html, 'aria-label="Fil d&#x27;Ariane"')).toBe(1);
    expect(count(html, '<header')).toBe(1);
    expect(count(html, '<main')).toBe(1);
    expect(html).toMatch(/<a href="#contenu"[^>]*>Aller au contenu<\/a>/);
    expect(html).toMatch(/<main id="contenu" tabindex="-1"/);
  });

  it('une seule entrée porte aria-current="page" dans la navigation, et c\'est la vue affichée', () => {
    const nav = tag(html, /<nav[^>]*aria-label="Navigation principale"[\s\S]*?<\/nav>/);
    expect(count(nav, 'aria-current="page"')).toBe(1);
    expect(nav).toMatch(/<button[^>]*data-view="TEAM_ANALYSIS"[^>]*aria-current="page"/);
  });

  it('fiche joueur : Base joueurs reste l\'entrée active, le fil d\'Ariane propose le retour', () => {
    const detail = renderShell({}, 'PLAYER_DETAIL');
    const nav = tag(detail, /<nav[^>]*aria-label="Navigation principale"[\s\S]*?<\/nav>/);
    expect(nav).toMatch(/<button[^>]*data-view="DASHBOARD"[^>]*aria-current="page"/);
    const crumbs = tag(detail, /<nav[^>]*aria-label="Fil d&#x27;Ariane"[\s\S]*?<\/nav>/);
    expect(crumbs).toMatch(/<button type="button"[^>]*>Base joueurs<\/button>/);
    expect(crumbs).toMatch(/aria-current="page">Fiche joueur</);
  });

  it('chaque groupe est nommé par son intitulé', () => {
    for (const id of ['nav-analyse', 'nav-equipes', 'nav-scouting']) {
      expect(html).toContain(`role="group" aria-labelledby="${id}"`);
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).not.toContain('nav-modeles');
  });

  it('aucun champ de recherche globale (elle n\'existe pas), aucun bouton sans action', () => {
    expect(html).not.toMatch(/type="search"|role="search"|Rechercher/);
    expect(html).not.toContain('Paramètres');
  });

  it('les libellés de la coque ne descendent pas sous 12 px', () => {
    expect(html).not.toMatch(/text-2xs|text-\[(9|10|11)px\]/);
  });
});

describe('Coque : barre latérale développée, réduite, responsive', () => {
  afterEach(() => { vi.unstubAllGlobals(); setStorageNamespace('__invalide__ !'); });

  it('développée par défaut : absente sous 768 px, rail de 64 px puis 240 px à partir de 1 024 px', () => {
    const aside = tag(renderShell(), /<aside[^>]*>/);
    expect(aside).toContain('data-collapsed="false"');
    expect(aside).toMatch(/class="hidden md:flex [^"]*\bw-16 lg:w-60"/);
    expect(aside).toContain('overflow-y-auto');
    expect(renderShell()).toMatch(/<button[^>]*aria-expanded="true"[^>]*aria-controls="tessera-sidebar"[^>]*data-shell="collapse"[\s\S]*?<span class="truncate">Réduire la navigation<\/span>/);
  });

  it('réduite (préférence du compte) : rail à toutes les largeurs, libellés gardés pour les lecteurs d\'écran', () => {
    const store = new Map<string, string>([[`${SIDEBAR_KEY}::s-fictif`, 'collapsed']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
    setStorageNamespace('s-fictif');
    const html = renderShell();
    const aside = tag(html, /<aside[^>]*>/);
    expect(aside).toContain('data-collapsed="true"');
    expect(aside).not.toContain('lg:w-60');
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-controls="tessera-sidebar"[^>]*data-shell="collapse"[\s\S]*?<span class="sr-only">Développer la navigation<\/span>/);
    expect(html).toContain('<span class="sr-only" data-nav-label="">Base joueurs</span>');
    expect(html).toContain('data-logo="symbol"');
  });

  it('la préférence d\'un autre compte n\'est pas lue', () => {
    const store = new Map<string, string>([[`${SIDEBAR_KEY}::s-autre`, 'collapsed']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: () => {}, removeItem: () => {} });
    setStorageNamespace('s-fictif');
    expect(tag(renderShell(), /<aside[^>]*>/)).toContain('data-collapsed="false"');
  });

  it('bouton de menu : visible sous 1 024 px seulement, lié au tiroir, fermé au départ', () => {
    const button = tag(renderShell(), /<button[^>]*aria-label="Ouvrir le menu"[^>]*>/);
    expect(button).toContain('aria-haspopup="dialog"');
    expect(button).toContain('aria-expanded="false"');
    expect(button).toContain('aria-controls="tessera-drawer"');
    expect(button).toMatch(/class="lg:hidden [^"]*\bw-11 h-11\b/);
  });

  it('tiroir fermé : la boîte de dialogue est vide, la page ne contient qu\'une navigation', () => {
    expect(renderShell()).toMatch(/<dialog id="tessera-drawer" aria-label="Menu de navigation"[^>]*><\/dialog>/);
  });
});

describe('Tiroir de navigation ouvert', () => {
  const auth = session({ role: 'member' });
  const drawer = renderToStaticMarkup(
    <NavDrawer id="tiroir-test" open onClose={() => {}} triggerRef={{ current: null }}>
      <ShellNav mode="drawer" idPrefix="tiroir" groups={visibleGroups(auth.role)} currentView="WATCHLIST" onNavigate={() => {}} watchlistCount={3} auth={auth}
        headerAction={<button type="button" aria-label="Fermer le menu">x</button>} />
    </NavDrawer>,
  );

  it('porte la navigation complète avec libellés visibles, cibles de 44 px et bouton de fermeture', () => {
    expect(drawer).toContain('aria-label="Menu de navigation"');
    expect(drawer).toContain('aria-label="Fermer le menu"');
    expect(drawer).toContain('aria-label="Navigation principale"');
    expect(drawer).toContain('<span class="truncate" data-nav-label="">Chasseur de pépites</span>');
    expect(drawer).toMatch(/<button[^>]*data-view="WATCHLIST"[^>]*aria-current="page"[^>]*class="[^"]*\bh-11\b/);
    expect(drawer).not.toContain('sr-only">Chasseur');
  });

  it('défile seul et ne dépasse jamais la largeur de l\'écran', () => {
    expect(drawer).toMatch(/<dialog[^>]*class="[^"]*w-\[min\(18rem,calc\(100vw-3rem\)\)\]/);
    // Le tiroir défile en entier (marque fixe en haut) : sur un écran bas, le compte ne masque pas les entrées
    expect(drawer).toMatch(/<dialog[^>]*><div class="h-full flex flex-col overflow-y-auto overscroll-contain"><div class="sticky top-0 /);
    expect(drawer).not.toMatch(/<nav class="[^"]*overflow-y-auto/);
  });

  it('compteur de la liste de suivi lisible, avec son unité pour les lecteurs d\'écran', () => {
    expect(drawer).toContain('3<span class="sr-only"> joueurs suivis</span>');
  });

  it('pas de bouton de réduction dans le tiroir ; les entrées du propriétaire restent absentes', () => {
    expect(drawer).not.toContain('Réduire la navigation');
    expect(drawer).not.toMatch(/Pronostics|Laboratoire|Labo paris|Modèles/);
  });
});

describe('Coque : compte, offre et déconnexion', () => {
  it('rôle ou offre affiché : toujours d\'après la session du serveur', () => {
    expect(accountStatus({ role: 'owner', entitlements: null })).toBe('Propriétaire');
    // Le propriétaire n'est pas une offre : une offre présente dans sa session n'est pas affichée
    expect(accountStatus({ role: 'owner', entitlements: entitlements('pro') })).toBe('Propriétaire');
    expect(accountStatus({ role: 'member', entitlements: entitlements('free') })).toBe('Offre Free');
    expect(accountStatus({ role: 'member', entitlements: entitlements('pro') })).toBe('Offre Pro');
    expect(accountStatus({ role: 'pro', entitlements: null })).toBeNull();
  });

  it.each([['free', 'Free'], ['pro', 'Pro']] as const)('compte client actif, offre %s : menu du compte, offre dans l\'en-tête, mêmes entrées', (plan, label) => {
    const html = renderShell({ entitlements: entitlements(plan) });
    const account = tag(html, /<div class="relative" data-shell="account">[\s\S]*?<\/button>/);
    expect(account).toMatch(/aria-haspopup="menu" aria-expanded="false"/);
    expect(account).toContain('<span class="sr-only">Compte : </span>');
    expect(account).toContain(`>Offre ${label}<`);
    expect(html).toMatch(new RegExp(`<a href="/compte"[^>]*data-shell="plan">Offre ${label}</a>`));
    expect(html).toContain('>Camille<');
    expect(html).not.toMatch(/Pronostics|Laboratoire|Labo paris|Modèles/);
    for (const t of ['Base joueurs', 'Chasseur de pépites', 'Comparaison', 'Joueurs similaires', 'Liste de suivi', 'Analyse d\'équipe', 'Recrutement', 'Rapports de scouting']) expect(navTitles(html)).toContain(t);
  });

  it('offres Free et Pro : la coque ne diffère que par le libellé de l\'offre et le verrou de Recrutement', () => {
    const free = renderShell({ entitlements: entitlements('free') }), pro = renderShell({ entitlements: entitlements('pro') });
    const unlocked = free
      .replace(/<svg[^>]*data-shell="lock(-rail)?"[^>]*>[\s\S]*?<\/svg>/g, '')
      .replace('<span class="sr-only">, offre Pro</span>', '');
    expect(unlocked.replace(/Offre Free/g, 'Offre X')).toBe(pro.replace(/Offre Pro/g, 'Offre X'));
  });

  it('Free : Recrutement reste dans la navigation, marqué verrouillé (icône et texte pour les lecteurs d\'écran) ; Pro : aucun verrou', () => {
    const free = renderShell({ entitlements: entitlements('free') });
    const entry = tag(free, /<button[^>]*data-view="RECRUITMENT"[\s\S]*?<\/button>/);
    expect(entry).toContain('data-nav-label="">Recrutement</span>');
    expect(entry).toContain('<span class="sr-only">, offre Pro</span>');
    expect(entry).toMatch(/data-shell="lock"/);
    expect(count(free, 'data-shell="lock"')).toBe(1);
    const pro = renderShell({ entitlements: entitlements('pro') });
    expect(pro).not.toMatch(/data-shell="lock/);
    // Propriétaire ou offres non appliquées (aucun droit remis) : rien n'est verrouillé, comme dans App.tsx
    expect(renderShell({ role: 'owner', entitlements: null })).not.toMatch(/data-shell="lock/);
    expect(renderShell({ provider: 'legacy', role: 'pro', entitlements: null })).not.toMatch(/data-shell="lock/);
  });

  it('Recrutement retenu pour toutes les offres (Free comme Pro) : verrou « indisponible pour le moment », jamais « offre Pro »', () => {
    for (const plan of ['free', 'pro'] as const) {
      const html = renderShell({ entitlements: { ...entitlements(plan), features: {}, pending: ['market.values', 'recruitment.use'] } });
      const entry = tag(html, /<button[^>]*data-view="RECRUITMENT"[\s\S]*?<\/button>/);
      expect(entry).toContain('<span class="sr-only">, indisponible pour le moment</span>');
      expect(entry).not.toMatch(/offre Pro|hors de votre offre/);
      expect(entry).toMatch(/data-shell="lock"/);
    }
  });

  it('propriétaire (compte Supabase) : mention Propriétaire, aucune offre affichée, entrées réservées présentes', () => {
    const html = renderShell({ role: 'owner', entitlements: entitlements('pro') });
    expect(tag(html, /<div class="relative" data-shell="account">[\s\S]*?<\/button>/)).toContain('>Propriétaire<');
    expect(html).toContain('data-shell="owner-tag">Propriétaire</span>');
    expect(html).not.toContain('data-shell="plan"');
    expect(html).not.toContain('Offre Pro');
    expect(navTitles(html)).toContain('Pronostics');
    expect(navTitles(html)).toContain('Laboratoire');
  });

  it('compte historique : nom sans lien vers la page du compte, déconnexion présente', () => {
    const html = renderShell({ provider: 'legacy', role: 'pro', entitlements: null });
    expect(html).not.toContain('href="/compte"');
    expect(html).toContain('>Camille<');
    const menu = renderToStaticMarkup(<AccountMenu auth={session({ provider: 'legacy', role: 'pro', entitlements: null })} labels="visible" defaultOpen />);
    expect(menu).not.toContain('href="/compte"');
    expect(menu).toMatch(/<button role="menuitem" tabindex="-1" type="button"[^>]*>[\s\S]*?Se déconnecter<\/button>/);
  });

  it('un rôle ou une offre ne se déduit jamais d\'un libellé : un membre dont l\'offre s\'appelle « Propriétaire » reste sans entrée réservée', () => {
    const html = renderShell({ role: 'member', entitlements: { ...entitlements('free'), label: 'Propriétaire' } });
    expect(html).not.toMatch(/Pronostics|Laboratoire/);
    expect(html).toContain('Offre Propriétaire');
  });

  it('déconnexion : une entrée nommée du menu du compte', () => {
    const menu = renderToStaticMarkup(<AccountMenu auth={session()} labels="visible" defaultOpen />);
    expect(menu).toMatch(/<div id="[^"]+-menu" role="menu" aria-labelledby="[^"]+-bouton"/);
    expect(menu).toMatch(/<button role="menuitem" tabindex="-1" type="button"[^>]*>[\s\S]*?Se déconnecter<\/button>/);
  });

  it('mode local ouvert (sans session) : ni compte, ni offre, ni déconnexion', () => {
    const html = renderShell({ user: null, open: true, role: 'owner', provider: 'legacy', entitlements: null });
    expect(html).not.toContain('data-shell="account"');
    expect(html).not.toContain('data-shell="plan"');
    expect(html).not.toContain('Se déconnecter');
  });

  it('bascule de thème : dans le menu du compte avec une session, dans la barre latérale sans session (état annoncé)', () => {
    expect(renderShell()).not.toContain('aria-pressed');
    expect(renderToStaticMarkup(<AccountMenu auth={session()} labels="visible" defaultOpen />)).toMatch(/role="menuitem"[^>]*>[\s\S]*?Passer au thème clair<\/button>/);
    expect(renderShell({ user: null, open: true, role: 'owner', provider: 'legacy', entitlements: null }))
      .toMatch(/<button type="button" aria-pressed="false" aria-label="Passer au thème clair"/);
  });
});

describe('Coque : palette de commandes, titre et annonces (phase 5C.2)', () => {
  const html = renderShell();

  it('bouton de la palette dans l\'en-tête : nommé, lié à la boîte de dialogue, raccourci déclaré ; absent sous 640 px (titre de la page gardé)', () => {
    const button = tag(html, /<button[^>]*data-shell="palette"[^>]*>/);
    expect(button).toContain('aria-haspopup="dialog"');
    expect(button).toContain('aria-expanded="false"');
    expect(button).toContain('aria-controls="tessera-palette"');
    expect(button).toContain('aria-keyshortcuts="Control+K Meta+K"');
    expect(button).toContain('aria-label="Aller à une page ou une commande"');
    expect(button).toMatch(/class="hidden sm:inline-flex /);
    expect(html).toContain('<kbd class="sv-kbd hidden md:inline-flex" aria-hidden="true">Ctrl K</kbd>');
  });

  it('palette fermée au départ : boîte de dialogue vide, aucun champ de saisie dans la page', () => {
    expect(html).toMatch(/<dialog id="tessera-palette" aria-label="Palette de commandes"[^>]*><\/dialog>/);
    expect(html).not.toContain('role="combobox"');
  });

  it('zone d\'annonce du changement de page, vide au premier affichage', () => {
    expect(html).toContain('<span role="status" aria-live="polite" class="sr-only" data-shell="announce"></span>');
  });

  it('le groupe réservé au propriétaire est signalé comme tel, et seulement pour lui', () => {
    expect(renderShell({ role: 'owner', entitlements: null })).toContain('data-shell="owner-tag">Propriétaire</span>');
    expect(html).not.toContain('data-shell="owner-tag"');
  });

  it('entrée active : trait d\'icône plus épais, pas seulement la couleur', () => {
    const active = tag(html, /<button[^>]*aria-current="page"[\s\S]*?<\/button>/);
    expect(active).toContain('stroke-width="2.25"');
    expect(active).toContain('font-medium');
    const idle = tag(html, /<button[^>]*data-view="DASHBOARD"[\s\S]*?<\/button>/);
    expect(idle).toContain('stroke-width="1.75"');
  });
});
