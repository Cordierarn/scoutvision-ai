/**
 * Analyse d'équipe (phase 5C.5A) : identité et contexte, logo absent, onglets, format des métriques,
 * intégrité des données (attaque et défense = ancien tableau « Résultats », liste du réseau = réseau
 * filtré, liste du onze = onze placé), sens du terrain, légende du réseau, données absentes, droits.
 * Équipes, joueurs et compétitions fictifs.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { PlayerData, TeamStats } from '../../types';
import type { TeamLineups, TeamNetwork } from '../../services/dataLoader';
import { ClientEntitlements, setEntitlements } from '../../services/entitlements';
import { TEAM_METRICS, teamMetric, teamMetricRanks } from '../../utils/teamMetrics';
import { DEFAULT_NETWORK_FILTERS, filterNetwork, linkScale, networkView } from '../../utils/passNetwork';
import { formationPositions, orderFormations } from '../../utils/teamLineups';
import { placeEleven } from '../../utils/lineup';
import { pitchPoint } from '../Pitch';
import TeamAnalysis from '../TeamAnalysis';
import { TeamHeader } from './TeamHeader';
import TeamStyleTab, { ATTACK_KEYS, DEFENCE_KEYS, formatTeamValue } from './TeamStyleTab';
import TeamNetworkTab, { NetworkList, linkWidth, networkLegend } from './TeamNetworkTab';
import { LineupList } from './TeamLineupTab';
import TeamSquadTab from './TeamSquadTab';
import { PitchModeSwitch, attackLabel } from './TeamParts';
import { TEAM_TABS, teamMemory } from './teamMemory';

const entitlements = (features: Record<string, boolean>): ClientEntitlements => ({
  plan: 'free', label: 'Free', features, data: { seasons: null, competitions: null }, quotas: null,
  upgrade: { eligible: true, plan: 'pro', label: 'Pro' }, pending: ['market.values', 'recruitment.use'],
});
afterEach(() => { setEntitlements(null); teamMemory.networkMode = 'pitch'; teamMemory.lineupMode = 'pitch'; });

// ============================================
// FIXTURES FICTIVES
// ============================================

const team = (id: string, name: string, over: Partial<Record<string, unknown>> = {}): TeamStats => ({
  team_id: id, team: name, competition: 'XYZ', league: 'Ligue fictive 2025-26', season: '2025-26', Matches: 20,
  'xG per 90': 1.43, 'xGA per 90': 1.18, 'npxG per 90': 1.34, 'npxGA per 90': 1.09, 'Shots per 90': 15.6, 'Shots against per 90': 12.2,
  'Goals per 90': 1.22, 'Goals against per 90': 1, 'Possession, %': 53.3, 'Field tilt': 57.1, PPDA: 8.7, 'Defensive line height': 38.2,
  'Direct speed': 2.55, 'Passes per sequence': 3.6, Style: 'High press', 'Style x': 0.2, 'Style y': 0.3, ...over,
} as unknown as TeamStats);
const TEAMS: TeamStats[] = [
  team('t1', 'Club Fictif'),
  team('t2', 'Union Imaginaire', { 'xG per 90': 2.1, 'xGA per 90': 0.8, 'Goals per 90': 2, PPDA: 12 }),
  team('t3', 'Racing Inventé', { 'xG per 90': 0.9, 'xGA per 90': 1.7, 'Shots per 90': 9, 'Possession, %': null }),
  team('t4', 'Sporting Chimère', { 'xG per 90': 1.1, 'npxGA per 90': 1.5, 'Goals against per 90': 1.9 }),
];
const HEADER = ['xG per 90', 'xGA per 90', 'Possession, %', 'PPDA', 'Field tilt'].map(k => teamMetric(k)!);

const player = (id: string, name: string, over: Record<string, unknown> = {}): PlayerData => ({
  'Player ID': id, Player: name, 'Team ID': 't1', Team: 'Club Fictif', Competition: 'XYZ', League: 'Ligue fictive 2025-26',
  Season: '2025-26', Position: 'CM', Age: 25, 'Minutes played': 1500, 'Market value': 3_000_000, 'Contract expires': '2028-06-30', ...over,
} as unknown as PlayerData);

const NETWORK: TeamNetwork = {
  matches: 10,
  players: {
    p_a: ['Élian Marchetti', 0.1, 0.5, 10, 300, 120],
    p_b: ['Noé Valdric', 0.35, 0.15, 10, 400, 380],
    p_c: ['Sacha Orlov', 0.55, 0.5, 8, 260, 300],
    p_d: ['Ilan Ferrandi', 0.8, 0.7, 6, 90, 150],
    p_e: ['Rémi Castagne', 0.6, 0.85, 3, 40, 30],
  },
  edges: [
    ['p_a', 'p_b', 120, 10], ['p_b', 'p_a', 60, 10],
    ['p_b', 'p_c', 150, 8], ['p_c', 'p_b', 110, 8],
    ['p_c', 'p_d', 70, 6], ['p_d', 'p_c', 40, 6],
    ['p_a', 'p_c', 15, 5],
    ['p_d', 'p_e', 25, 3],
  ],
};

const slot = (n: number, x: number, y: number, players: [string, string, number][]) => ({ slot: n, x, y, players });
const LINEUPS: TeamLineups = {
  matches: 12,
  formations: [{
    formation: '4-3-3', matches: 9, slots: [
      slot(1, 0.05, 0.5, [['g1', 'Gardien Fictif', 9]]),
      slot(2, 0.25, 0.1, [['d1', 'Latéral Imaginaire', 8], ['d9', 'Doublure Inventée', 1]]),
      slot(3, 0.22, 0.38, [['d2', 'Axial Fictif', 9]]),
      slot(4, 0.22, 0.62, [['d3', 'Axial Chimère', 9]]),
      slot(5, 0.25, 0.9, [['d4', 'Latéral Fictif', 9]]),
      slot(6, 0.45, 0.5, [['m1', 'Sentinelle Fictive', 9]]),
      slot(7, 0.55, 0.3, [['m2', 'Relayeur Fictif', 7], ['m9', 'Relayeur Bis', 2]]),
      slot(8, 0.55, 0.7, [['m3', 'Relayeur Imaginaire', 9]]),
      slot(9, 0.8, 0.12, [['a1', 'Ailier Fictif', 9]]),
      slot(10, 0.85, 0.5, [['a2', 'Avant-centre Fictif', 9]]),
      slot(11, 0.8, 0.88, [['a3', 'Ailier Imaginaire', 9]]),
    ],
  }],
};

// ============================================
// EN-TÊTE ET IDENTITÉ
// ============================================

const headerProps = (over: Partial<React.ComponentProps<typeof TeamHeader>> = {}): React.ComponentProps<typeof TeamHeader> => ({
  name: 'Club Fictif', logo: undefined, competition: 'XYZ', leagueName: 'Ligue fictive', seasonLabel: '2025/26', matches: 20,
  isCup: false, inProgress: false, mainFormation: orderFormations(LINEUPS)[0], lineupsLoading: false, lineupMatches: 12,
  style: 'High press', reliability: 'observed', ranks: teamMetricRanks(TEAMS[0], TEAMS, HEADER), ...over,
});

describe('en-tête de l\'équipe', () => {
  it('le nom de l\'équipe est le titre de page (h1), jamais tronqué ; saison, matchs et compétition visibles', () => {
    const html = renderToStaticMarkup(<TeamHeader {...headerProps()} />);
    expect(html).toMatch(/<h1 class="[^"]*break-words[^"]*">Club Fictif<\/h1>/);
    expect(html.match(/<h1 class="([^"]*)"/)?.[1]).not.toMatch(/truncate|line-clamp/);
    expect(html).toContain('2025/26');
    expect(html).toContain('20 matchs');
    expect(html).toContain('XYZ');                     // compétition inconnue de l'index : code affiché, rien d'inventé
    expect(html).toContain('4-3-3');
    expect(html).toContain('9 / 20 matchs');
  });

  it('logo absent : écusson neutre, nom en titre de l\'écusson, aucune image cassée', () => {
    const html = renderToStaticMarkup(<TeamHeader {...headerProps({ logo: undefined })} />);
    expect(html).not.toContain('<img');
    expect(html).toMatch(/<span class="[^"]*w-14 h-14[^"]*" title="Club Fictif"><svg/);
  });

  it('valeurs au format français, rang en percentile ; valeur absente : « N/D » et « Sans rang », jamais 0', () => {
    const html = renderToStaticMarkup(<TeamHeader {...headerProps({ ranks: teamMetricRanks(TEAMS[2], TEAMS, HEADER) })} />);
    expect(html).toContain('0,90');                     // xG / 90 de l'équipe 3
    expect(html).toContain('57,1 %');                   // Field tilt
    expect(html).toContain('N/D');                      // possession absente
    expect(html).toContain('Sans rang');
    expect(html).not.toMatch(/>0,0 %</);
    expect(html).toContain('P = rang percentile parmi les 4 équipes de Ligue fictive');
  });

  it('formation et style absents : « N/D » ; compositions en chargement : « … » ; style non établi sous 5 matchs', () => {
    const missing = renderToStaticMarkup(<TeamHeader {...headerProps({ mainFormation: undefined, style: undefined, reliability: 'unknown' })} />);
    expect(missing.match(/N\/D/g)?.length).toBeGreaterThanOrEqual(2);
    expect(renderToStaticMarkup(<TeamHeader {...headerProps({ lineupsLoading: true, mainFormation: undefined })} />)).toContain('…');
    const early = renderToStaticMarkup(<TeamHeader {...headerProps({ matches: 3, reliability: 'insufficient' })} />);
    expect(early).toContain('Non établi (3 matchs)');
  });

  it('coupe d\'Europe et saison en cours : étiquette et note de prudence', () => {
    const cup = renderToStaticMarkup(<TeamHeader {...headerProps({ isCup: true, matches: 4 })} />);
    expect(cup).toContain('Coupe d&#x27;Europe');
    expect(cup).toContain('à lire avec prudence');
    const live = renderToStaticMarkup(<TeamHeader {...headerProps({ inProgress: true })} />);
    expect(live).toContain('Saison en cours');
  });
});

// ============================================
// ONGLETS, PAGE SANS ÉQUIPE, CLAVIER
// ============================================

describe('onglets', () => {
  it('cinq onglets, clés et ordre inchangés (mémoire), première section renommée « Vue d\'ensemble »', () => {
    expect(TEAM_TABS.map(t => t.key)).toEqual(['STYLE', 'LINEUP', 'NETWORK', 'SQUAD', 'SHOTS']);
    expect(TEAM_TABS[0].label).toBe('Vue d\'ensemble');
  });

  it('page sans équipe : titre de page, liste d\'onglets accessible (désactivée), un seul onglet focalisable', () => {
    teamMemory.team = '';
    const html = renderToStaticMarkup(<TeamAnalysis playerData={[]} teamStats={[]} />);
    expect(html).toContain('<h1');
    expect(html).toContain('role="tablist"');
    expect(html.match(/role="tab"/g)).toHaveLength(5);
    expect(html.match(/tabindex="0"[^>]*role="tab"|role="tab"[^>]*tabindex="0"/g)).toHaveLength(1);
    expect(html).toContain('sv-analysis');             // rien sous 12 px dans la page
    expect(html).toContain('Choisissez une équipe');
  });

  it('bascule terrain / liste : groupe nommé, état annoncé (aria-pressed)', () => {
    const html = renderToStaticMarkup(<PitchModeSwitch mode="list" onChange={() => {}} label="Affichage du onze" />);
    expect(html).toContain('role="group" aria-label="Affichage du onze"');
    expect(html).toMatch(/aria-pressed="false"[^>]*>.*Terrain/);
    expect(html).toMatch(/aria-pressed="true"[^>]*>.*Liste/);
  });
});

// ============================================
// VUE D'ENSEMBLE : INTÉGRITÉ DES VALEURS
// ============================================

describe('vue d\'ensemble : attaque et défense', () => {
  it('les deux tableaux reprennent exactement les 8 métriques et les rangs de l\'ancien tableau « Résultats »', () => {
    const old = ['xG per 90', 'xGA per 90', 'npxG per 90', 'npxGA per 90', 'Shots per 90', 'Shots against per 90', 'Goals per 90', 'Goals against per 90'];
    expect([...ATTACK_KEYS, ...DEFENCE_KEYS].sort()).toEqual([...old].sort());
    const byKey = (keys: string[]) => teamMetricRanks(TEAMS[0], TEAMS, keys.map(k => TEAM_METRICS.find(m => m.key === k)!));
    const before = new Map(byKey(old).map(r => [r.def.key, [r.value, r.rank, r.teams]]));
    [...byKey(ATTACK_KEYS), ...byKey(DEFENCE_KEYS)].forEach(r => expect([r.value, r.rank, r.teams]).toEqual(before.get(r.def.key)));
    expect(DEFENCE_KEYS.every(k => TEAM_METRICS.find(m => m.key === k)!.direction === 'lower')).toBe(true);
  });

  it('rendu : panneaux Attaque, Défense et Style de jeu ; valeurs formatées en français', () => {
    const html = renderToStaticMarkup(<TeamStyleTab team={TEAMS[0]} teams={TEAMS} leagueName="Ligue fictive" allSeasons={false} />);
    expect(html).toContain('>Attaque<');
    expect(html).toContain('>Défense<');
    expect(html).toContain('Style de jeu');
    expect(html).toContain('15,6');
    expect(html).toContain('53,3 %');
    expect(formatTeamValue(teamMetricRanks(TEAMS[2], TEAMS, [teamMetric('Possession, %')!])[0])).toBe('N/D');
  });
});

// ============================================
// TERRAIN ET RÉSEAU DE PASSES
// ============================================

describe('sens du terrain', () => {
  it('vertical : attaque vers le haut ; horizontal : vers la droite (géométrie inchangée)', () => {
    expect(pitchPoint(1, 0.5, 'vertical')).toEqual({ left: 50, top: 0 });
    expect(pitchPoint(0, 0, 'vertical')).toEqual({ left: 0, top: 100 });
    expect(pitchPoint(1, 0.25, 'horizontal')).toEqual({ left: 100, top: 25 });
    expect(attackLabel('vertical')).toContain('vers le haut');
    expect(attackLabel('horizontal')).toContain('vers la droite');
  });
});

describe('réseau de passes', () => {
  const view = networkView(NETWORK)!;
  const shown = filterNetwork(view, DEFAULT_NETWORK_FILTERS);

  it('épaisseur des traits : même formule qu\'avant (0,4 + 2,6 × part du lien le plus fréquent)', () => {
    const ls = linkScale(shown.links);
    expect(linkWidth(ls(shown.links[0]))).toBeCloseTo(3);
    expect(linkWidth(0)).toBeCloseTo(0.4);
  });

  it('légende : liens et joueurs extrêmes du réseau affiché', () => {
    const legend = networkLegend(shown);
    const perMatch = shown.links.map(l => l.perMatch);
    expect(legend.thickest!.perMatch).toBe(Math.max(...perMatch));
    expect(legend.thinnest!.perMatch).toBe(Math.min(...perMatch));
    expect(legend.biggest!.perMatch).toBe(Math.max(...shown.players.map(p => p.perMatch)));
    expect(networkLegend({ players: [], links: [], hiddenLinks: 0, hiddenPlayers: 0 })).toEqual({});
  });

  it('vue liste : mêmes liens et mêmes joueurs que le terrain, dans le même ordre, valeurs par match en français', () => {
    const html = renderToStaticMarkup(<NetworkList shown={shown} networkMatches={view.matches} selectedId="p_b" onChoose={() => {}} />);
    const rows = [...html.matchAll(/data-link="([^"]+)">([^<]+) <span[^>]*>↔<\/span> ([^<]+)<\/span>/g)].map(m => `${m[1]}|${m[2]}|${m[3]}`);
    const name = new Map(shown.players.map(p => [p.id, p.name]));
    expect(rows).toEqual(shown.links.map(l => `${l.a}|${l.b}|${name.get(l.a)}|${name.get(l.b)}`));
    shown.links.forEach(l => expect(html).toContain(`${l.ab} puis ${l.ba} passes dans chaque sens`));
    shown.links.forEach(l => expect(html).toContain(`>${l.perMatch.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}<`));
    const players = [...html.matchAll(/aria-pressed="(?:true|false)"[^>]*>([^<]+)<\/button>/g)].map(m => m[1]);
    expect(players).toEqual(shown.players.map(p => p.name));
    expect(html).not.toMatch(/truncate/);
    expect(html).toContain('overflow-x-auto');        // tableau dense : défilement dans son conteneur
  });

  it('onglet en vue liste : rendu sans mesurer le terrain ; filtres et bascule présents', () => {
    teamMemory.networkMode = 'list';
    const html = renderToStaticMarkup(<TeamNetworkTab teamKey="k" network={NETWORK} networkError={null} onRetry={() => {}} players={[]} teamMatches={12} />);
    expect(html).toContain('data-team="network-list"');
    expect(html).toContain('Joueurs présents');
    expect(html).toContain('aria-label="Affichage du réseau de passes"');
    expect(html).toContain('10 matchs avec réseau sur 12 matchs de l&#x27;équipe');
  });

  it('réseau absent : message explicite ; chargement : état de chargement, jamais « aucune donnée »', () => {
    expect(renderToStaticMarkup(<TeamNetworkTab teamKey="k" network={null} networkError={null} onRetry={() => {}} players={[]} teamMatches={12} />))
      .toContain('Aucun réseau de passes pour cette équipe');
    const loading = renderToStaticMarkup(<TeamNetworkTab teamKey="k" network={undefined} networkError={null} onRetry={() => {}} players={[]} teamMatches={12} />);
    expect(loading).toContain('role="status"');
    expect(loading).not.toContain('Aucun réseau');
  });

  it('offre sans réseaux de passes : message de l\'offre, aucun réseau rendu', () => {
    setEntitlements(entitlements({ 'teams.networks': false }));
    const html = renderToStaticMarkup(<TeamNetworkTab teamKey="k" network={NETWORK} networkError={null} onRetry={() => {}} players={[]} teamMatches={12} locked />);
    expect(html).toContain('Réseaux de passes');
    expect(html).not.toContain('Élian Marchetti');
  });
});

// ============================================
// ONZE : LISTE
// ============================================

describe('onze en liste', () => {
  it('mêmes cases, mêmes postes et mêmes titularisations que le terrain', () => {
    const formation = orderFormations(LINEUPS)[0];
    const eleven = placeEleven(formation.slots);
    const positions = formationPositions(formation);
    const html = renderToStaticMarkup(<LineupList eleven={eleven} positions={positions} byId={new Map()} formation="4-3-3" onChoose={() => {}} />);
    expect(html.match(/<tr/g)!.length - 1).toBe(eleven.length);
    eleven.forEach(e => expect(html).toContain(e.starter!.name));
    expect(html).toContain('Onze en 4-3-3');
    expect(html).not.toMatch(/truncate/);
  });
});

// ============================================
// EFFECTIF : DROITS TRANSFERMARKT
// ============================================

describe('effectif : valeur et contrat selon le droit market.values', () => {
  const props = {
    teamKey: 'k', lineups: LINEUPS, lineupsError: null, onRetryLineups: () => {}, teamMatches: 12, profile: null,
    players: [player('m1', 'Sentinelle Fictive'), player('a2', 'Avant-centre Fictif', { 'Market value': null })],
  };

  it('sans le droit : colonnes masquées, aucune valeur, note de l\'offre', () => {
    setEntitlements(entitlements({ 'market.values': false, 'recruitment.use': false }));
    const html = renderToStaticMarkup(<TeamSquadTab {...props} />);
    expect(html).not.toContain('>Valeur<');
    expect(html).not.toContain('>Contrat<');
    expect(html).not.toContain('3 M€');
    expect(html).toContain('data-analysis="market-locked"');
  });

  it('avec le droit (ou sans offre) : colonnes et valeurs, absence = « – »', () => {
    const html = renderToStaticMarkup(<TeamSquadTab {...props} />);
    expect(html).toContain('>Valeur<');
    expect(html).toContain('06/2028');
    expect(html).not.toContain('data-analysis="market-locked"');
  });
});

// ============================================
// SOURCES : AUCUN CALCUL DÉPLACÉ, AUCUNE COULEUR ÉCRITE, TEXTE LISIBLE
// ============================================

describe('sources de l\'Analyse d\'équipe', () => {
  const files = ['TeamHeader.tsx', 'TeamParts.tsx', 'TeamNetworkTab.tsx', 'TeamLineupTab.tsx', 'TeamStyleTab.tsx', 'TeamSquadTab.tsx', 'TeamShotsTab.tsx']
    .map(f => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8'));

  it('aucune couleur écrite (jetons seulement) ni texte sous 12 px', () => {
    files.forEach(src => {
      expect(src).not.toMatch(/#[0-9a-fA-F]{6}\b|rgba?\(/);
      expect(src).not.toMatch(/text-2xs|text-\[(9|10|11)px\]/);
    });
  });
});
