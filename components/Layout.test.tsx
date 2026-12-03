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
