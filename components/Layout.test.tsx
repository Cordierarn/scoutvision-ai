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
const navTitles = (html: string) => [...html.matchAll(/<button[^>]*title="([^"]+)"/g)].map(m => m[1].replace(/&#x27;/g, '\''));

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
import { visibleGroups } from './shell/navigation';
import { SIDEBAR_KEY } from './shell/shellState';
import { setStorageNamespace } from '../services/userStorage';
import type { SessionState } from '../services/authService';
import type { ClientEntitlements } from '../services/entitlements';

const entitlements = (plan: 'free' | 'pro'): ClientEntitlements => ({
  plan, label: plan === 'pro' ? 'Pro' : 'Free', features: {}, data: { seasons: null, competitions: null }, quotas: null,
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
    expect(nav).toMatch(/<button[^>]*title="Analyse d&#x27;équipe"[^>]*aria-current="page"/);
  });

  it('fiche joueur : Base joueurs reste l\'entrée active, le fil d\'Ariane propose le retour', () => {
    const detail = renderShell({}, 'PLAYER_DETAIL');
    const nav = tag(detail, /<nav[^>]*aria-label="Navigation principale"[\s\S]*?<\/nav>/);
    expect(nav).toMatch(/<button[^>]*title="Base joueurs"[^>]*aria-current="page"/);
    const crumbs = tag(detail, /<nav[^>]*aria-label="Fil d&#x27;Ariane"[\s\S]*?<\/nav>/);
    expect(crumbs).toMatch(/<button type="button"[^>]*>Base joueurs<\/button>/);
    expect(crumbs).toMatch(/aria-current="page">Fiche joueur</);
  });

  it('chaque groupe est nommé par son intitulé', () => {
    for (const id of ['nav-joueurs', 'nav-equipes', 'nav-rapports']) {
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
    expect(renderShell()).toMatch(/<button[^>]*aria-expanded="true"[^>]*aria-controls="tessera-sidebar"[^>]*title="Réduire la navigation"/);
  });

  it('réduite (préférence du compte) : rail à toutes les largeurs, libellés gardés pour les lecteurs d\'écran', () => {
    const store = new Map<string, string>([[`${SIDEBAR_KEY}::s-fictif`, 'collapsed']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
    setStorageNamespace('s-fictif');
    const html = renderShell();
    const aside = tag(html, /<aside[^>]*>/);
    expect(aside).toContain('data-collapsed="true"');
    expect(aside).not.toContain('lg:w-60');
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-controls="tessera-sidebar"[^>]*title="Développer la navigation"/);
    expect(html).toContain('<span class="sr-only">Base joueurs</span>');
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
    expect(drawer).toContain('<span class="truncate">Chasseur de pépites</span>');
    expect(drawer).toMatch(/<button[^>]*title="Liste de suivi"[^>]*aria-current="page"[^>]*class="[^"]*\bh-11\b/);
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

  it.each([['free', 'Free'], ['pro', 'Pro']] as const)('compte client actif, offre %s : lien vers le compte, offre dans l\'en-tête, mêmes entrées', (plan, label) => {
    const html = renderShell({ entitlements: entitlements(plan) });
    expect(html).toMatch(new RegExp(`<a href="/compte" title="Mon compte · Offre ${label}"`));
    expect(html).toMatch(new RegExp(`<a href="/compte"[^>]*data-shell="plan">Offre ${label}</a>`));
    expect(html).toContain('>Camille<');
    expect(html).not.toMatch(/Pronostics|Laboratoire|Labo paris|Modèles/);
    for (const t of ['Base joueurs', 'Chasseur de pépites', 'Comparaison', 'Joueurs similaires', 'Liste de suivi', 'Analyse d\'équipe', 'Recrutement', 'Rapports de scouting']) expect(navTitles(html)).toContain(t);
  });

  it('offres Free et Pro : la coque ne diffère que par le libellé de l\'offre', () => {
    const free = renderShell({ entitlements: entitlements('free') }), pro = renderShell({ entitlements: entitlements('pro') });
    expect(free.replace(/Offre Free/g, 'Offre X')).toBe(pro.replace(/Offre Pro/g, 'Offre X'));
  });

  it('propriétaire (compte Supabase) : mention Propriétaire, aucune offre affichée, entrées réservées présentes', () => {
    const html = renderShell({ role: 'owner', entitlements: entitlements('pro') });
    expect(html).toContain('title="Mon compte · Propriétaire"');
    expect(html).not.toContain('data-shell="plan"');
    expect(html).not.toContain('Offre Pro');
    expect(navTitles(html)).toContain('Pronostics');
    expect(navTitles(html)).toContain('Laboratoire');
  });

  it('compte historique : nom sans lien vers la page du compte, déconnexion présente', () => {
    const html = renderShell({ provider: 'legacy', role: 'pro', entitlements: null });
    expect(html).not.toContain('href="/compte"');
    expect(html).toContain('>Camille<');
    expect(navTitles(html)).toContain('Se déconnecter');
  });

  it('un rôle ou une offre ne se déduit jamais d\'un libellé : un membre dont l\'offre s\'appelle « Propriétaire » reste sans entrée réservée', () => {
    const html = renderShell({ role: 'member', entitlements: { ...entitlements('free'), label: 'Propriétaire' } });
    expect(html).not.toMatch(/Pronostics|Laboratoire/);
    expect(html).toContain('Offre Propriétaire');
  });

  it('déconnexion : un bouton nommé, dans le bloc du compte', () => {
    const html = renderShell();
    const account = tag(html, /<div[^>]*data-shell="account"[\s\S]*?<\/aside>/);
    expect(account).toMatch(/<button type="button" title="Se déconnecter"/);
    expect(account).toMatch(/<span class="[^"]*">Se déconnecter<\/span>/);
  });

  it('mode local ouvert (sans session) : ni compte, ni offre, ni déconnexion', () => {
    const html = renderShell({ user: null, open: true, role: 'owner', provider: 'legacy', entitlements: null });
    expect(html).not.toContain('data-shell="account"');
    expect(html).not.toContain('data-shell="plan"');
    expect(html).not.toContain('Se déconnecter');
  });

  it('bascule de thème présente dans la barre latérale, état annoncé', () => {
    expect(renderShell()).toMatch(/<button type="button" aria-pressed="false" aria-label="Passer au thème clair"/);
  });
});
