/** Fiche joueur (phase 5C.3B) : identité, faits, tessellation, droits Transfermarkt, actions (joueurs et rôles fictifs) */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlayerData } from '../../types';
import { DEFAULT_ROLE_PRESETS, RolePreset, roleIndex, roleIndexOrNull } from '../../utils/rolePresets';
import { ClientEntitlements, setEntitlements } from '../../services/entitlements';
import { setStorageNamespace } from '../../services/userStorage';
import { addToWatchlist } from '../../services/storageService';
import PlayerCard from '../PlayerCard';
import { PlayerHero } from './PlayerHero';
import { ProfileTessellation, tileDescription } from './ProfileTessellation';
import { WatchButton } from './ProfileLayout';
import { allocate, buildTessellation, TESSELLATION_COLUMNS } from './profileTessellation';
import { evolutionComparable, frenchDate, heroFacts, PROFILE_SECTIONS } from './playerProfile';

/** Rôle fictif : deux familles (Progression, Défense), un critère inversé */
const PRESET: RolePreset = {
  positions: ['CM'],
  metrics: { 'Progressive passes per 90': 40 },
  weights: { 'Progressive runs per 90': 2, 'Interceptions per 90': 1, 'Dribbled past per 90': -1 },
};

const player = (over: Partial<PlayerData> = {}): PlayerData => ({
  Player: 'Élian Marchetti', 'Player ID': 'fictif-1', Team: 'Club Fictif', Competition: 'XYZ', League: 'Ligue fictive 2025-26',
  Position: 'CM', Age: 24, 'Birth date': '2001-05-09', Height: 181, Foot: 'Left', 'Minutes played': 1830, 'Minutes share': 0.72,
  'Matches played': 22, Starts: 20, Rating: 7.04, 'Rating pct': 81,
  'Progressive passes per 90': 6.1, 'Progressive passes per 90 pct': 91,
  'Progressive runs per 90': 2.2, 'Progressive runs per 90 pct': 64,
  'Interceptions per 90': 1.1,
  'Dribbled past per 90': 0.4, 'Dribbled past per 90 pct': 12,
  ...over,
} as unknown as PlayerData);

const entitlements = (features: Record<string, boolean>): ClientEntitlements => ({
  plan: 'free', label: 'Free', features, data: { seasons: null, competitions: null }, quotas: null,
  upgrade: { eligible: true, plan: 'pro', label: 'Pro' }, pending: ['market.values', 'recruitment.use', 'players.bio'],
});

afterEach(() => { setEntitlements(null); vi.unstubAllGlobals(); setStorageNamespace('__invalide__ !'); });

describe('tessellation : répartition au plus grand reste', () => {
  it('somme exacte, au moins une unité chacun, plus grand reste d\'abord', () => {
    expect(allocate([3, 2], 12)).toEqual([7, 5]);
    expect(allocate([1, 1, 1], 8)).toEqual([3, 3, 2]);
    expect(allocate([100, 1], 8)).toEqual([7, 1]);
    for (const w of [[5, 3, 2, 1], [1], [2, 2, 2, 2, 2, 2, 2, 2]]) {
      const out = allocate(w, 12);
      expect(out.reduce((a, b) => a + b, 0)).toBe(12);
      expect(Math.min(...out)).toBeGreaterThanOrEqual(1);
    }
    expect(() => allocate([1, 1, 1], 2)).toThrow();
  });
});

describe('tessellation : construite sur l\'indice du rôle existant, sans donnée inventée', () => {
  const layout = buildTessellation(player(), PRESET)!;
  const tiles = layout.rows.flatMap(r => r.tiles);

  it('familles de « Toutes les métriques », part de chaque famille dans le rôle, 12 colonnes par rangée', () => {
    expect(layout.rows.map(r => r.label)).toEqual(['Progression', 'Défense / récupération']);
    expect(layout.rows.reduce((s, r) => s + r.share, 0)).toBeCloseTo(1, 10);
    for (const row of layout.rows) expect(row.share).toBeCloseTo(row.tiles.reduce((s, t) => s + t.roleShare, 0), 10);
    for (const row of layout.rows) expect(row.tiles.reduce((s, t) => s + t.columns, 0)).toBe(TESSELLATION_COLUMNS);
    // Poids : éliminatoire au poids de base du rôle, classement au sien, inversé en valeur absolue
    expect(tiles.reduce((s, t) => s + t.roleShare, 0)).toBeCloseTo(1, 10);
  });

  it('indice identique à roleIndex ; percentile absent : N/D, jamais 0, ignoré dans l\'indice', () => {
    expect(layout.index).toBe(roleIndex(player(), PRESET));
    const missing = tiles.find(t => t.metric === 'Interceptions per 90')!;
    expect(missing).toMatchObject({ percentile: null, scored: null, tier: null, indexShare: 0 });
    expect(missing.columns).toBeGreaterThan(0);
    expect(layout.missing).toBe(1);
  });

  it('poids négatif : percentile du pipeline écrit, palier du percentile compté (100 - P)', () => {
    const inverted = tiles.find(t => t.metric === 'Dribbled past per 90')!;
    expect(inverted).toMatchObject({ percentile: 12, scored: 88, inverted: true, tier: 'above' });
    expect(tileDescription(inverted)).toContain('percentile 12, compté 88 (moins c\'est mieux)');
    expect(tileDescription(tiles.find(t => t.metric === 'Interceptions per 90')!)).toContain('donnée absente (N/D)');
  });

  it('aucun percentile du rôle : pas d\'indice inventé', () => {
    const empty = buildTessellation(player({ 'Progressive passes per 90 pct': undefined, 'Progressive runs per 90 pct': undefined, 'Dribbled past per 90 pct': undefined } as Partial<PlayerData>), PRESET)!;
    expect(empty.index).toBeNull();
    expect(roleIndexOrNull(player({ 'Progressive passes per 90 pct': undefined, 'Progressive runs per 90 pct': undefined, 'Dribbled past per 90 pct': undefined } as Partial<PlayerData>), PRESET)).toBeNull();
  });

  it('chaque rôle défini se dispose sans erreur (12 colonnes par famille, parts des familles = 100 %)', () => {
    for (const [name, preset] of Object.entries(DEFAULT_ROLE_PRESETS)) {
      const metrics = [...Object.keys(preset.metrics), ...Object.keys(preset.weights ?? {})];
      const full = player(Object.fromEntries(metrics.map(m => [`${m} pct`, 50])) as Partial<PlayerData>);
      const l = buildTessellation(full, preset);
      expect(l, name).not.toBeNull();
      expect(l!.rows.reduce((s, r) => s + r.share, 0), name).toBeCloseTo(1, 10);
      for (const row of l!.rows) expect(row.tiles.reduce((s, t) => s + t.columns, 0), name).toBe(Math.max(TESSELLATION_COLUMNS, row.tiles.length));
      expect(l!.index, name).toBe(roleIndex(full, preset));
    }
  });
});

describe('tessellation : rendu accessible', () => {
  const html = renderToStaticMarkup(<ProfileTessellation player={player()} roles={[{ name: 'Relayeur fictif', preset: PRESET, index: roleIndex(player(), PRESET) }]} seasonLabel="2025/26" />);

  it('valeur écrite sur chaque tuile, N/D en pointillé, cuivre absent tant qu\'aucune tuile n\'est choisie', () => {
    expect(html).toContain('P91');
    expect(html).toMatch(/data-tile="missing"[^>]*class="[^"]*border-dashed border-line-control/);
    expect(html).not.toMatch(/ring-selected ring-offset/);
    expect(html).not.toMatch(/bg-accent/);
    expect(html).toContain('aria-pressed="false"');
  });

  it('forme compacte : familles de même hauteur, part du rôle écrite, largeur au prorata du poids', () => {
    // Familles du rôle fictif : Progression (2 métriques) et Défense / récupération (2), parts écrites en clair
    const shares = buildTessellation(player(), PRESET)!.rows.map(r => `${Math.round(r.share * 100)} % du rôle`);
    for (const text of shares) expect(html).toContain(text);
    expect(html).not.toMatch(/grid-row|gridRow|grid-template-rows/);
    const tiles = html.match(/<button[^>]*data-tile[^>]*>/g)!;
    expect(tiles).toHaveLength(4);
    for (const tag of tiles) {
      expect(tag).toContain('min-h-[4.5rem]');
      expect(tag).toMatch(/style="flex:\d+ 1 0%"/);
    }
    // Libellé jamais coupé : il passe à la ligne (ni troncature ni limite de lignes)
    expect(html).not.toMatch(/leading-tight (truncate|line-clamp)/);
  });

  it('légende : rôle, indice, population et saison ; équivalent en tableau ; pas de texte sous 12 px', () => {
    expect(html).toContain('Relayeur fictif · indice');
    expect(html).toContain('joueurs du même rôle et du même niveau de compétition, saison 2025/26');
    expect(html).toContain('1 métrique sur 4 sans percentile');
    expect(html).toContain('<caption class="sr-only">Métriques de l&#x27;indice du rôle Relayeur fictif, par famille</caption>');
    expect(html).not.toMatch(/text-2xs|text-\[(8|9|10|11)px\]/);
  });

  it('aucun rôle évaluable : message, pas de grille vide', () => {
    expect(renderToStaticMarkup(<ProfileTessellation player={player()} roles={[]} seasonLabel="2025/26" />)).toContain('Aucune donnée disponible');
  });
});

describe('en-tête : identité et faits', () => {
  it('faits sans valeur inventée ; taille et pied toujours présents, « N/D » si absents', () => {
    const facts = heroFacts(player(), { name: 'Relayeur fictif', index: 72 });
    expect(facts.map(f => f.id)).toEqual(['poste', 'role', 'age', 'minutes', 'taille', 'pied']);
    expect(facts.find(f => f.id === 'age')).toMatchObject({ value: '24 ans', sub: '09/05/2001' });
    expect(facts.find(f => f.id === 'pied')?.value).toBe('Gauche');
    expect(facts.find(f => f.id === 'taille')?.value).toBe('181 cm');
    const sparse = heroFacts(player({ Age: undefined, Position: undefined, 'Minutes played': undefined, Height: undefined, Foot: undefined } as Partial<PlayerData>), undefined);
    expect(sparse.filter(f => f.value === null).map(f => f.id)).toEqual(['poste', 'role', 'age', 'minutes', 'taille', 'pied']);
    expect(frenchDate('1999-12-31')).toBe('31/12/1999');
    expect(frenchDate(undefined)).toBeUndefined();
  });

  it('nom en titre de page, poste en encre neutre, photo et logo absents remplacés', () => {
    const html = renderToStaticMarkup(<PlayerHero player={player({ Image: undefined, 'Team logo': undefined } as Partial<PlayerData>)} facts={heroFacts(player({ Age: undefined } as Partial<PlayerData>), undefined)} inProgress={null} actions={null} />);
    expect(html).toMatch(/<h1 id="fiche-nom" class="font-serif[^"]*">Élian Marchetti<\/h1>/);
    expect(html).toContain('>ÉM<');
    expect(html).toContain('lucide-shield');
    expect(html).toMatch(/data-fact="age"[\s\S]*?N\/D/);
    expect(html).not.toMatch(/text-accent|bg-accent|border-accent/);
  });
});

describe('évolution sur un an : une valeur absente n\'est pas un 0 (bogue corrigé)', () => {
  it('comparable seulement si les deux saisons ont une valeur numérique', () => {
    const current = player();
    expect(evolutionComparable(current, player({ 'Progressive runs per 90': 1.9 } as Partial<PlayerData>), 'Progressive runs per 90')).toBe(true);
    expect(evolutionComparable(current, player({ 'Progressive runs per 90': undefined } as Partial<PlayerData>), 'Progressive runs per 90')).toBe(false);
    expect(evolutionComparable(current, player({ 'Progressive runs per 90': null } as unknown as Partial<PlayerData>), 'Progressive runs per 90')).toBe(false);
    expect(evolutionComparable(current, player({ 'Progressive runs per 90': 0 } as Partial<PlayerData>), 'Progressive runs per 90')).toBe(true);
  });
});

describe('liste de suivi depuis la fiche', () => {
  it('le libellé dit l\'action, selon la ligne joueur-saison', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
    vi.stubGlobal('window', { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} });
    setStorageNamespace('s-fictif');
    expect(renderToStaticMarkup(<WatchButton player={player()} />)).toContain('Ajouter au suivi');
    addToWatchlist(player());
    expect(renderToStaticMarkup(<WatchButton player={player()} />)).toContain('Retirer du suivi');
    expect(renderToStaticMarkup(<WatchButton player={player({ League: 'Ligue fictive 2024-25' } as Partial<PlayerData>)} />)).toContain('Ajouter au suivi');
  });
});

describe('fiche complète : sections, actions et droits', () => {
  const render = () => renderToStaticMarkup(<PlayerCard player={player()} onBack={() => {}} allPlayers={[player(), player({ 'Player ID': 'fictif-2', Player: 'Noa Verdier' } as Partial<PlayerData>)]} />);

  it('un titre de page puis les sections dans l\'ordre de la barre de sections', () => {
    const html = render();
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    const ids = [...html.matchAll(/<section id="(fiche-[a-z]+)"/g)].map(m => m[1]);
    expect(ids).toEqual(PROFILE_SECTIONS.map(s => s.id));
    expect(html).toContain('aria-label="Sections de la fiche"');
    expect(html).toContain('class="sv-profile ');
  });

  it('propriétaire ou offres non appliquées : valeur, estimation, contrat, taille et pied ; export proposé', () => {
    const html = render();
    expect(html).toContain('data-profile="market"');
    expect(html).toMatch(/data-fact="taille"[\s\S]*?181 cm/);
    expect(html).toMatch(/data-fact="pied"[\s\S]*?Gauche/);
    expect(html).toContain('data-action="export"');
    expect(html).toContain('data-action="watch"');
    expect(html).toContain('data-action="generate"');
  });

  it('compte client sans droit Transfermarkt ni export : valeur, estimation et contrat verrouillés ; taille et pied retenus (5F)', () => {
    setEntitlements(entitlements({ 'export.pdf': false, 'market.values': false, 'recruitment.use': false, 'players.bio': false }));
    const html = render();
    expect(html).not.toContain('data-profile="market"');
    expect(html).toContain('data-profile="market-locked"');
    expect(html).toContain('Valeur marché, valeur estimée et contrat : fonction indisponible pour le moment.');
    // Phase 5F (droits version 4) : taille, pied et date de naissance retenus par le serveur ; la fiche dit pourquoi
    expect(html).toMatch(/data-fact="taille"[\s\S]*?Indisponible pour le moment/);
    expect(html).toMatch(/data-fact="pied"[\s\S]*?Indisponible pour le moment/);
    expect(html).not.toContain('181 cm');
    expect(html).not.toContain('data-action="export"');
    expect(html).toContain('Export PDF : fonction incluse dans l&#x27;offre Pro');
    expect(html).toContain('Valeur de marché et estimation : fonction indisponible pour le moment.');
  });

  it('droit Transfermarkt confirmé (players.bio) : taille et pied affichés, comme avant la phase 5F', () => {
    setEntitlements(entitlements({ 'export.pdf': true, 'market.values': false, 'recruitment.use': false, 'players.bio': true }));
    const html = render();
    expect(html).toMatch(/data-fact="taille"[\s\S]*?181 cm/);
    expect(html).toMatch(/data-fact="pied"[\s\S]*?Gauche/);
    expect(html).toContain('data-profile="market-locked"');
    expect(html).not.toContain('data-profile="market"');
    expect(html).toContain('data-action="export"');
  });

  it('le cuivre ne code ni le poste ni une performance', () => {
    const html = render();
    expect(html).not.toMatch(/!text-accent|!bg-accent\/10|!border-accent/);
    expect(html).not.toMatch(/text-accent mt-5/);
  });
});
