/**
 * Pages d'analyse (phase 5C.4) : Comparaison, Joueurs similaires, Chasseur de pépites.
 * Identité, sélection et remplacement, vue mobile, droits Transfermarkt, intégrité des scores et des classements,
 * navigation entre les pages, filtres. Joueurs, clubs et compétitions fictifs.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlayerData } from '../../types';
import { ClientEntitlements, setEntitlements } from '../../services/entitlements';
import { comparisonEntry, replaceEntry } from '../../utils/comparison';
import { SIMILARITY_METRICS } from '../../utils/positionMetrics';
import { defaultFilters, findSimilar } from '../../utils/similarity';
import { DEFAULT_ROLE_PRESETS, roleIndex, roleIndexBreakdown } from '../../utils/rolePresets';
import { DEFAULT_CONSTRAINTS, effectiveThresholds, filterProspects } from '../../utils/prospects';
import { formatMetricValue } from '../../utils/metricFormat';
import { PlayerIdentity, marketLockedText } from './AnalysisParts';
import { scrollIntoContent, scrollTarget } from './scroll';
import PlayerComparison, { MetricList, comparisonMemory, prepareComparison } from '../PlayerComparison';
import SimilarityFinder, { similarityMemory } from '../SimilarityFinder';
import Prospects, { IndexBreakdown, hunterMemory } from '../Prospects';

const entitlements = (features: Record<string, boolean>): ClientEntitlements => ({
  plan: 'free', label: 'Free', features, data: { seasons: null, competitions: null }, quotas: null,
  upgrade: { eligible: true, plan: 'pro', label: 'Pro' }, pending: ['market.values', 'recruitment.use'],
});
const FREE = () => entitlements({ 'export.csv': false, 'export.pdf': false, 'market.values': false, 'recruitment.use': false });

afterEach(() => { setEntitlements(null); vi.unstubAllGlobals(); });

const ST = SIMILARITY_METRICS.FWD;
const row = (over: Record<string, unknown> = {}): PlayerData => ({
  'Player ID': 'f1', Player: 'Élian Marchetti', 'Team ID': 't1', Team: 'Club Fictif', Competition: 'XYZ', League: 'Ligue fictive 2025-26',
  Season: '2025-26', Position: 'ST', 'League tier': 1, Age: 24, 'Minutes played': 1800, 'Matches played': 20, 'Passport country': 'FR',
  'Market value': 4_000_000, ...over,
} as unknown as PlayerData);
const striker = (id: string, name: string, pct: number, over: Record<string, unknown> = {}) =>
  row({ 'Player ID': id, Player: name, ...Object.fromEntries(ST.flatMap(k => [[k, pct / 100], [`${k} pct`, pct]])), ...over });

// ============================================
// PIÈCES PARTAGÉES
// ============================================

describe('identité d\'un joueur', () => {
  it('nom, club, poste, âge, saison et nationalité ; jamais tronqué', () => {
    const html = renderToStaticMarkup(<PlayerIdentity player={row()} as="h2" />);
    expect(html).toContain('<h2');
    expect(html).toContain('Élian Marchetti');
    expect(html).toContain('Club Fictif');
    expect(html).toContain('24 ans');
    expect(html).toContain('25-26');
    expect(html).toContain('Nationalité');
    expect(html.match(/<h2 class="([^"]*)"/)?.[1]).toMatch(/break-words/);
    expect(html.match(/<h2 class="([^"]*)"/)?.[1]).not.toMatch(/truncate|line-clamp/);
  });

  it('âge absent : « Âge inconnu », jamais « 0 ans » ; club absent : « Club inconnu »', () => {
    const html = renderToStaticMarkup(<PlayerIdentity player={row({ Age: null, Team: '' })} />);
    expect(html).toContain('Âge inconnu');
    expect(html).not.toContain('0 ans');
    expect(html).toContain('Club inconnu');
  });
});

describe('défilement limité à la zone de contenu (régression : l\'en-tête sortait de l\'écran)', () => {
  it('position cible : écart sous le bord haut du conteneur, jamais négative', () => {
    expect(scrollTarget(200, 640, 64, 12)).toBe(764);
    expect(scrollTarget(0, 10, 64, 12)).toBe(0);
  });

  it('fait défiler le conteneur défilant le plus proche et donne le focus sans défilement', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    const scrollTo = vi.fn();
    const scroller = { scrollTop: 100, scrollTo, getBoundingClientRect: () => ({ top: 64 }) };
    const focus = vi.fn();
    const el = { parentElement: { closest: () => scroller }, getBoundingClientRect: () => ({ top: 500 }), scrollIntoView: vi.fn() } as unknown as HTMLElement;
    scrollIntoContent(el, { focus: { focus } as unknown as HTMLElement });
    expect(scrollTo).toHaveBeenCalledWith({ top: 524, behavior: 'auto' });   // mouvement réduit : pas d'animation
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect((el as unknown as { scrollIntoView: ReturnType<typeof vi.fn> }).scrollIntoView).not.toHaveBeenCalled();
  });

  it('Joueurs similaires n\'appelle plus scrollIntoView (qui faisait défiler la coque)', () => {
    const source = readFileSync(new URL('../SimilarityFinder.tsx', import.meta.url), 'utf8');
    expect(source).not.toContain('scrollIntoView(');
    expect(source).toContain('scrollIntoContent(');
  });
});

// ============================================
// COMPARAISON
// ============================================

describe('comparaison : remplacement d\'un joueur', () => {
  const a = comparisonEntry(striker('a', 'Ana Fictive', 60));
  const b = comparisonEntry(striker('b', 'Bruno Fictif', 50));
  const c = comparisonEntry(striker('c', 'Carla Fictive', 40));

  it('remplace sur place : ordre (donc couleurs) des autres conservé', () => {
    const out = replaceEntry([a, b], 0, c);
    expect(out.status).toBe('replaced');
    expect(out.entries.map(e => e.pid)).toEqual(['c', 'b']);
  });

  it('refuse un joueur déjà présent ailleurs, accepte de reprendre le même', () => {
    expect(replaceEntry([a, b], 0, b)).toEqual({ entries: [a, b], status: 'duplicate' });
    expect(replaceEntry([a, b], 1, b).status).toBe('replaced');
  });

  it('position invalide : rien ne change', () => {
    expect(replaceEntry([a, b], 2, c)).toEqual({ entries: [a, b], status: 'invalid' });
    expect(replaceEntry([a, b], -1, c).status).toBe('invalid');
  });
});

describe('comparaison : rendu', () => {
  const data = [striker('a', 'Ana Fictive', 70), striker('b', 'Bruno Fictif', 55, { Age: null, 'Market value': null })];

  it('cartes : identité, Remplacer, Voir la fiche ; valeur affichée pour le propriétaire', () => {
    prepareComparison(data);
    const html = renderToStaticMarkup(<PlayerComparison data={data} onSelectPlayer={() => {}} />);
    expect(html).toContain('Joueur 1 : Ana Fictive');
    expect(html).toContain('Remplacer Ana Fictive par un autre joueur');
    expect(html).toContain('Voir la fiche de Bruno Fictif');
    expect(html).toContain('Âge inconnu');
    expect(html).toMatch(/Valeur/);
    expect(html).toContain('N/D');                   // valeur absente : jamais 0
    expect(html).toContain('class="sv-analysis');
  });

  it('sans droit market.values : aucune valeur, aucun « N/D » de valeur', () => {
    setEntitlements(FREE());
    prepareComparison(data);
    const html = renderToStaticMarkup(<PlayerComparison data={data} onSelectPlayer={() => {}} />);
    expect(html).not.toMatch(/>Valeur</);
    expect(html).not.toContain('N/D');
    expect(html).not.toContain('4 M');
  });

  it('venue d\'une autre page : lien de retour ; sans sélection, plus de lien', () => {
    prepareComparison(data, { view: 'SIMILARITY', label: 'Joueurs similaires' });
    expect(renderToStaticMarkup(<PlayerComparison data={data} onNavigate={() => {}} />)).toContain('Retour à Joueurs similaires');
    expect(comparisonMemory().origin).toEqual({ view: 'SIMILARITY', label: 'Joueurs similaires' });
    expect(renderToStaticMarkup(<PlayerComparison data={data} />)).not.toContain('Retour à');
    prepareComparison([]);
    expect(renderToStaticMarkup(<PlayerComparison data={data} onNavigate={() => {}} />)).not.toContain('Retour à');
  });

  it('vue mobile métrique par métrique : mêmes valeurs que le tableau, donnée absente « – », jamais 0', () => {
    const p = [striker('a', 'Ana Fictive', 70), striker('b', 'Bruno Fictif', 55, { [ST[0]]: null, [`${ST[0]} pct`]: null })];
    const raw = renderToStaticMarkup(<MetricList players={p} names={['Fictive', 'Fictif']} metrics={[ST[0], ST[1]]} viewMode="raw" onRemoveMetric={() => {}} />);
    expect(raw).toContain(formatMetricValue(ST[0], 0.7));
    expect(raw).toContain(formatMetricValue(ST[1], 0.55));
    expect(raw).toContain('donnée absente');
    expect(raw).toContain(`Retirer la métrique`);
    expect(raw).toContain('(meilleure valeur)');
    const pct = renderToStaticMarkup(<MetricList players={p} names={['Fictive', 'Fictif']} metrics={[ST[0]]} viewMode="percentile" onRemoveMetric={() => {}} />);
    expect(pct).toContain('70');
    expect(pct).toContain('pas de percentile');
  });
});

// ============================================
// JOUEURS SIMILAIRES
// ============================================

describe('joueurs similaires : classement identique au calcul', () => {
  const ref = striker('r', 'Rémi Fictif', 60);
  const data = [ref, ...[58, 75, 61, 40, 66, 52].map((p, i) => striker(`c${i}`, `Candidat Fictif ${i}`, p))];

  it('ordre et scores des cartes mobiles et des lignes = findSimilar', () => {
    similarityMemory().reference = comparisonEntry(ref);
    similarityMemory().filters = { ...defaultFilters(false), minMinutes: 0 };
    similarityMemory().candidateId = null;
    const html = renderToStaticMarkup(<SimilarityFinder data={data} onSelectPlayer={() => {}} onNavigate={() => {}} />);
    const expected = findSimilar(ref, data, { ...defaultFilters(false), minMinutes: 0 }, 20).results;
    const rows = [...html.matchAll(/aria-label="(\d+)\. ([^,"]+), similarité (\d+) : voir le détail"/g)].map(m => [m[2], m[3]]);
    const cards = [...html.matchAll(/aria-label="(\d+)\. ([^,"]+), score (\d+) sur 100 : voir le détail"/g)].map(m => [m[2], m[3]]);
    const want = expected.map(r => [String(r.player.Player), String(Math.round(r.score as number))]);
    expect(rows).toEqual(want);
    expect(cards).toEqual(want);
    expect(html).toContain('Comparer Rémi Fictif et Candidat Fictif');
  });

  it('carte de référence : valeur seulement avec le droit market.values', () => {
    similarityMemory().reference = comparisonEntry(ref);
    expect(renderToStaticMarkup(<SimilarityFinder data={data} onSelectPlayer={() => {}} />)).toMatch(/>Valeur</);
    setEntitlements(FREE());
    expect(renderToStaticMarkup(<SimilarityFinder data={data} onSelectPlayer={() => {}} />)).not.toMatch(/>Valeur</);
  });

  it('détail du candidat : ce que le score mesure et ne mesure pas, retour à la liste', () => {
    const top = findSimilar(ref, data, { ...defaultFilters(false), minMinutes: 0 }, 20).results[0];
    similarityMemory().reference = comparisonEntry(ref);
    similarityMemory().candidateId = top.id;
    const html = renderToStaticMarkup(<SimilarityFinder data={data} onSelectPlayer={() => {}} />);
    expect(html).toContain('Il ne mesure ni le niveau, ni la valeur');
    expect(html).toContain('Retour à la liste');
    expect(html).toContain('Candidat n° 1 de la liste');
  });
});

// ============================================
// CHASSEUR DE PÉPITES
// ============================================

describe('chasseur de pépites', () => {
  const roleName = Object.keys(DEFAULT_ROLE_PRESETS).find(n => DEFAULT_ROLE_PRESETS[n].positions.includes('CB'))!;
  const preset = DEFAULT_ROLE_PRESETS[roleName];
  const keys = [...new Set([...Object.keys(preset.metrics), ...Object.keys(preset.weights ?? {})])];
  const cb = (id: string, name: string, pct: number, over: Record<string, unknown> = {}) => row({
    'Player ID': id, Player: name, Position: 'CB', Age: 21, 'Minutes played': 1500, 'Market value': 2_000_000,
    'Contract expires': '2027-06-30', ...Object.fromEntries(keys.flatMap(k => [[k, pct / 10], [`${k} pct`, pct]])), ...over,
  });
  const data = [cb('h1', 'Hugo Fictif', 95), cb('h2', 'Inès Fictive', 90), cb('h3', 'Jules Fictif', 99), cb('h4', 'Kim Fictive', 20)];

  const render = () => {
    Object.assign(hunterMemory(), { role: roleName, strictness: 1, constraints: { ...DEFAULT_CONSTRAINTS }, compare: [] });
    return renderToStaticMarkup(<Prospects data={data} onSelectPlayer={() => {}} onNavigate={() => {}} />);
  };

  it('rangs et indices des lignes et des cartes = filterProspects + roleIndex', () => {
    const html = render();
    const caps = { marketValue: true, contract: true, estimate: false };
    const expected = filterProspects(data, preset, 1, DEFAULT_CONSTRAINTS, caps).players.map(p => [String(p.Player), String(roleIndex(p, preset))]);
    const rows = [...html.matchAll(/aria-label="\d+\. ([^,"]+), indice (\d+) : ouvrir la fiche"/g)].map(m => [m[1], m[2]]);
    const cards = [...html.matchAll(/aria-label="\d+\. ([^:"]+) : ouvrir la fiche \(indice du rôle (\d+)\)"/g)].map(m => [m[1], m[2]]);
    expect(expected.length).toBeGreaterThan(0);
    expect(rows).toEqual(expected);
    expect(cards).toEqual(expected);
    expect(html).not.toContain('Kim Fictive');
  });

  it('propriétaire : colonnes et filtres valeur et contrat ; sans droit : retirés, phrase de verrou, classement inchangé', () => {
    const owner = render();
    expect(owner).toContain('>Valeur<');
    expect(owner).toContain('Valeur de marché maximum');
    setEntitlements(FREE());
    const free = render();
    expect(free).not.toContain('>Valeur<');
    expect(free).not.toContain('>Contrat<');
    expect(free).not.toContain('Valeur de marché maximum');
    expect(free).not.toContain('Fin de contrat');
    expect(free).toContain(marketLockedText().replace(/'/g, '&#x27;'));
    const ranks = (h: string) => [...h.matchAll(/aria-label="(\d+\. [^,"]+), indice/g)].map(m => m[1]);
    expect(ranks(free)).toEqual(ranks(owner));
  });

  it('sans droit : aucune contrainte de marché appliquée, même si une ligne porte encore une valeur', () => {
    setEntitlements(FREE());
    const rich = [...data, cb('h5', 'Léo Fictif', 97, { 'Market value': 90_000_000 })];
    Object.assign(hunterMemory(), { role: roleName, strictness: 1, constraints: { ...DEFAULT_CONSTRAINTS }, compare: [] });
    const html = renderToStaticMarkup(<Prospects data={rich} onSelectPlayer={() => {}} />);
    const names = [...html.matchAll(/aria-label="\d+\. ([^,"]+), indice/g)].map(m => m[1]);
    const none = { marketValue: false, contract: false, estimate: false };
    expect(names).toEqual(filterProspects(rich, preset, 1, DEFAULT_CONSTRAINTS, none).players.map(p => String(p.Player)));
    expect(names).toContain('Léo Fictif');
    expect(html).not.toContain('valeur de marché indisponible');
  });

  it('explication de l\'indice, sélection pour la comparaison, titre de page', () => {
    const html = render();
    expect(html).toContain('Ce que l&#x27;indice mesure, et ce qu&#x27;il ne mesure pas');
    expect(html).toContain('Sélectionner Hugo Fictif pour la comparaison');
    expect(html).toMatch(/<h1[^>]*font-serif/);
    expect(html).not.toContain('!text-[9px]');   // plus d'étiquette forcée à 9 px (la règle .sv-analysis porte le reste à 12 px)
  });

  it('décomposition compacte : mêmes nombres que roleIndexBreakdown', () => {
    const b = roleIndexBreakdown(data[0], preset)!;
    const html = renderToStaticMarkup(<IndexBreakdown player={data[0]} breakdown={b} compact />);
    expect(html).toContain(`>${b.total}<`);
    expect((html.match(/<li /g) ?? []).length).toBe(b.terms.length);
    expect(effectiveThresholds(preset, 1)).toBeTruthy();
  });
});
