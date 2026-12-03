/** Palette de commandes et menu du compte : rendu, rôles ARIA, états (comptes fictifs) */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SessionState } from '../../services/authService';
import type { ClientEntitlements } from '../../services/entitlements';
import { AccountMenu, accountInitial } from './AccountMenu';
import { CommandPalette, CommandPaletteBody } from './CommandPalette';
import { buildCommands } from './commands';
import { visibleGroups } from './navigation';

const commands = buildCommands({
  groups: visibleGroups('member'), currentView: 'TEAM_ANALYSIS', can: f => f !== 'recruitment.use', upgradeLabel: 'Pro',
  accountHref: '/compte', signedIn: true, theme: 'dark', sidebarCollapsed: false, recent: ['WATCHLIST'],
});
const body = renderToStaticMarkup(<CommandPaletteBody commands={commands} onRun={() => {}} uid="p" />);

describe('palette de commandes : rendu ouvert', () => {
  it('champ en combobox relié à la liste, option active annoncée, sans recherche de données', () => {
    expect(body).toMatch(/<input[^>]*role="combobox"[^>]*aria-expanded="true"[^>]*aria-controls="p-liste"[^>]*aria-autocomplete="list"[^>]*aria-activedescendant="p-recent-WATCHLIST"[^>]*aria-label="Rechercher une page ou une commande"/);
    expect(body).toContain('<div id="p-liste" role="listbox" aria-label="Commandes"');
    expect(body).not.toContain('type="search"');
  });

  it('groupes nommés, dans l\'ordre : récentes, pages, compte et préférences', () => {
    const groups = [...body.matchAll(/role="group" aria-labelledby="([^"]+)"/g)].map(m => m[1]);
    expect(groups).toEqual(['p-Rcentes', 'p-Pages', 'p-Compteetprfrences']);
    for (const id of groups) expect(body).toContain(`id="${id}"`);
  });

  it('une seule option sélectionnée ; la page affichée porte aria-current', () => {
    expect(body.split('aria-selected="true"').length - 1).toBe(1);
    expect(body).toMatch(/id="p-page-TEAM_ANALYSIS" role="option" aria-selected="false" aria-current="page"/);
  });

  it('page hors de l\'offre : cadenas et précision lisible par les lecteurs d\'écran', () => {
    const option = body.match(/<div id="p-page-RECRUITMENT"[\s\S]*?<\/div>/)?.[0] ?? '';
    expect(option).toContain('lucide-lock');
    expect(option).toContain('<span class="sr-only">Verrouillée, </span>Offre Pro');
  });

  it('aucune commande du propriétaire pour un compte client', () => {
    expect(body).not.toMatch(/Pronostics|Laboratoire/);
  });

  it('aide au clavier, zone d\'annonce des résultats, textes d\'au moins 12 px', () => {
    expect(body).toContain('<kbd class="sv-kbd">Échap</kbd> fermer');
    expect(body).toMatch(/<span role="status" aria-live="polite" class="sr-only"><\/span>/);
    expect(body).not.toMatch(/text-2xs|text-\[(9|10|11)px\]/);
  });

  it('fermée : boîte de dialogue vide et nommée', () => {
    expect(renderToStaticMarkup(<CommandPalette id="pal" open={false} commands={commands} onRun={() => {}} onClose={() => {}} />))
      .toMatch(/^<dialog id="pal" aria-label="Palette de commandes" class="sv-palette [^"]*"><\/dialog>$/);
  });
});

const entitlements = (plan: 'free' | 'pro'): ClientEntitlements => ({
  plan, label: plan === 'pro' ? 'Pro' : 'Free', features: {}, data: { seasons: null, competitions: null }, quotas: null,
  upgrade: { eligible: plan === 'free', plan: plan === 'free' ? 'pro' : null, label: plan === 'free' ? 'Pro' : null }, pending: [],
});
const session = (over: Partial<SessionState> = {}): SessionState => ({ user: 'camille', open: false, role: 'member', provider: 'supabase', storageNamespace: 's-fictif', entitlements: entitlements('free'), ...over });
const menu = (over: Partial<SessionState> = {}, open = true) => renderToStaticMarkup(<AccountMenu auth={session(over)} labels="visible" defaultOpen={open} />);

describe('menu du compte', () => {
  it('fermé : bouton de menu nommé (nom et offre), sans liste rendue', () => {
    const html = menu({}, false);
    expect(html).toMatch(/<button type="button" id="[^"]+-bouton" aria-haspopup="menu" aria-expanded="false"/);
    expect(html).not.toContain('aria-controls');
    expect(html).not.toContain('role="menu"');
    expect(html).toContain('<span class="sr-only">Compte : </span><span class="block truncate text-ink">Camille</span><span class="block truncate text-xs text-ink-3">Offre Free</span>');
  });

  it('ouvert : entrées dans l\'ordre (compte, thème, déconnexion), séparateur, focus géré par le menu', () => {
    const html = menu();
    expect(html).toMatch(/aria-expanded="true" aria-controls="([^"]+)-menu"/);
    const items = [...html.matchAll(/role="menuitem" tabindex="-1"[^>]*>[\s\S]*?(Mon compte|Passer au thème clair|Se déconnecter)/g)].map(m => m[1]);
    expect(items).toEqual(['Mon compte', 'Passer au thème clair', 'Se déconnecter']);
    expect(html).toContain('<a role="menuitem" tabindex="-1" href="/compte"');
    expect(html).toContain('Profil, offre et abonnement');
    expect(html).toContain('role="separator"');
  });

  it('propriétaire : mention Propriétaire, jamais une offre, même si la session en contient une', () => {
    const html = menu({ role: 'owner', entitlements: entitlements('pro') });
    expect(html).toContain('Propriétaire');
    expect(html).not.toContain('Offre');
  });

  it('compte historique : ni page du compte ni offre inventée ; déconnexion présente', () => {
    const html = menu({ provider: 'legacy', role: 'pro', entitlements: null });
    expect(html).not.toContain('/compte');
    expect(html).not.toContain('Offre');
    expect(html).toContain('Se déconnecter');
  });

  it('aucun identifiant interne : l\'espace de stockage du compte n\'est jamais affiché (seul le nom déjà montré par la coque)', () => {
    const html = menu({ storageNamespace: 's-secret-fictif' });
    expect(html).not.toContain('s-secret-fictif');
    expect(html).not.toContain('data-user');
  });

  it('rail : libellés gardés pour les lecteurs d\'écran ; initiale du compte', () => {
    expect(renderToStaticMarkup(<AccountMenu auth={session()} labels="hidden" />)).toContain('<span class="sr-only"><span class="sr-only">Compte : </span>');
    expect(accountInitial('camille')).toBe('C');
    expect(accountInitial('  ')).toBe('?');
    expect(accountInitial(null)).toBe('?');
  });
});
