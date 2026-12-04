/**
 * Recrutement (phase 5C.5B) : en-tête et repères, logo absent, besoins et légende, contraintes actives, ordre,
 * intégrité de la liste (tableau, tableau resserré et cartes : mêmes candidats, même ordre, mêmes valeurs),
 * valeurs absentes, vue indisponible (Free, Pro sans droit confirmé), accès du propriétaire, valeur masquée dans
 * le dossier, texte lisible. Les candidats sortent du moteur réel (searchCandidates) sur des joueurs fictifs.
 */
import React from 'react';
import { readFileSync, readdirSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { PlayerData } from '../../types';
import type { AgeCurves, MarketValues, TransferModel } from '../../services/dataLoader';
import { ClientEntitlements, can, setEntitlements } from '../../services/entitlements';
import type { RolePreset } from '../../utils/rolePresets';
import {
  Candidate, DEFAULT_FILTERS, Models, NEED_HIGH, NEED_MEDIUM, SlotNeed, Target, candidateView, displayIndex, projectionError, searchCandidates,
} from '../../utils/recruitment';
import { lockedHint } from '../shell/navigation';
import RecruitmentPage from '../RecruitmentPage';
import CandidateTable, { candidateLabel } from './CandidateTable';
import CandidateDossier from './CandidateDossier';
import NeedsPanel from './NeedsPanel';
import { RecruitmentFacts, RecruitmentHeader, needCounts } from './RecruitmentHeader';
import RecruitmentUnavailable from './RecruitmentUnavailable';
import { SORT_LABELS, SortKey, activeConstraints } from './SearchControls';
import { NEED_LEGEND, formatDay, formatEuros } from './shared';

const entitlements = (plan: 'free' | 'pro', pending: string[], features: Record<string, boolean> = {}): ClientEntitlements => ({
  plan, label: plan === 'pro' ? 'Pro' : 'Free', features, data: { seasons: null, competitions: null }, quotas: null,
  upgrade: plan === 'pro' ? { eligible: false, plan: null, label: null } : { eligible: true, plan: 'pro', label: 'Pro' }, pending,
});
afterEach(() => { setEntitlements(null); });

// ============================================
// FIXTURES FICTIVES
// ============================================

const player = (id: string, name: string, over: Record<string, string | number | undefined> = {}): PlayerData => ({
  'Player ID': id, Player: name, 'Team ID': `club-${id}`, Team: 'Union Imaginaire', Competition: 'BBB', League: 'Ligue seconde fictive',
  'League tier': 2, Position: 'CB', Age: 24, 'Matches played': 25, 'Minutes played': 2000, 'A pct': 70, 'B pct': 60, ...over,
});
const curves: AgeCurves = { pairs: 100, curves: { CB: { A: { beta: -0.5, ages: { '24': [1, 100], '31': [-4, 40] } } } } };
const transfer: TransferModel = {
  pairs: 1000, movers: 200, clubChanges: 100, context: ['Team field tilt'],
  leagues: { AAA: { level: 4, moves: 80 }, BBB: { level: -2, moves: 40 } }, tierLevels: { '1': 4, '2': 0 },
  metrics: { A: { league: 1, context: [0.5], leagueChange: -2, clubChange: -1 }, B: { league: 2, context: [0], leagueChange: 0, clubChange: 0 } },
  validation: null,
};
const models: Models = { curves, transfer };
const target: Target = { teamId: 'club-fictif', competition: 'AAA', tier: 1, context: { 'Team field tilt': 60 } };
const preset: RolePreset = { positions: ['CB'], metrics: { A: 50 }, weights: { B: 1 } };
const POOL: PlayerData[] = [
  player('p1', 'Élian Marchetti', { 'A pct': 92, 'B pct': 88 }),
  player('p2', 'Noé Valcourt', { 'A pct': 81, 'B pct': 74, Age: 31, Competition: 'AAA', 'League tier': 1, Team: 'Racing Inventé' }),
  player('p3', 'Sacha Brémont', { 'A pct': 77, 'B pct': 70, Age: undefined }),
  player('p4', 'Ilan Dervaux', { 'A pct': 66, 'B pct': 79, 'Minutes played': 1000 }),
  player('p5', 'Timéo Lascaux', { 'A pct': 58, 'B pct': 52 }),
];
const MARKET: MarketValues = {
  scrapedAt: '2026-11-04',
  players: new Map([
    ['p1', { value: 12_000_000, contract: '2027-06-30', estimated: 9_500_000 }],
    ['p2', { value: 800_000, contract: '2029-06-30', estimated: 1_400_000 }],
    ['p4', { value: 2_500_000 }],
  ]),
};
const AS_OF = new Date('2026-12-01T00:00:00Z');
const BASELINE = 55;
const search = (market: MarketValues | null) => searchCandidates({ pool: POOL, preset, target, models, baseline: BASELINE, filters: { ...DEFAULT_FILTERS, minMinutes: 900 }, market, asOf: AS_OF, limit: 100 });
const CANDIDATES: Candidate[] = search(MARKET).candidates;

// Largeurs de liste (px) qui donnent chaque présentation (fitCandidateColumns ; détail dans candidateTable.test.tsx)
const WIDTHS = { table: 900, compact: 480, cards: 320 };
const table = (layout: 'table' | 'compact' | 'cards', candidates = CANDIDATES, hasMarket = true) => renderToStaticMarkup(
  <CandidateTable candidates={candidates} selectedId="p1" onSelect={() => {}} incumbentNext={BASELINE} hasMarket={hasMarket} hasComplements={false}
    fewMinutes={1200} sorted={{ column: 'projection', direction: 'descending' }} width={WIDTHS[layout]} />,
);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, '\'').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
// Montants et milliers au format fr-FR : espaces insécables ramenées à une espace, comme dans `text`
const euros = (value: number | undefined) => formatEuros(value).replace(/\s+/g, ' ');
const rows = (html: string) => html.split('data-candidate-row').slice(1);
const labels = (html: string) => rows(html).map(r => r.match(/aria-label="([^"]+)"/)?.[1].replace(/&#x27;/g, '\''));

const need = (slot: number, over: Partial<SlotNeed>): SlotNeed => ({
  placed: { slot: { slot, position: 'CB', x: 0.3, y: 0.5, players: [] }, starter: null, backups: [] },
  position: 'CB', need: 50, level: 'medium', flags: [], ...over,
} as unknown as SlotNeed);
const forecast = (now: number, next: number) => ({ now, next, parts: { regression: 0, age: 0, league: 0, context: 0, adaptation: 0 }, metrics: {} });
const NEEDS: SlotNeed[] = [
  need(1, { level: 'low', need: 12, rank: 88, starter: player('s1', 'Maël Octave'), presetName: 'Défenseur relanceur', forecast: forecast(81, 78) }),
  need(2, { level: 'high', need: 71, rank: 29, starter: player('s2', 'Élian Marchetti'), presetName: 'Défenseur d\'anticipation', forecast: forecast(48.4, 44.6), flags: ['contract'] as SlotNeed['flags'] }),
  need(3, { level: 'unknown', need: 100, position: 'FB' }),
  need(4, { level: 'medium', need: 45, rank: 55, starter: player('s4', 'Noé Valcourt'), presetName: 'Défenseur relanceur', forecast: forecast(60, 58) }),
];
const needsPanel = (needs: SlotNeed[], order: number[], selected?: number) => renderToStaticMarkup(
  <NeedsPanel needs={needs} order={order} selectedIndex={selected} onSelectNeed={() => {}} formations={[]} onChooseFormation={() => {}}
    positionData={{ contradictions: 0, checked: 11, suspect: false }} leagueName="Ligue fictive" manualPosition="CB" onManualPosition={() => {}} />,
);

// ============================================
// EN-TÊTE ET REPÈRES
// ============================================

describe('Recrutement : en-tête', () => {
  it('le titre de page est le nom de l\'équipe, avec la compétition, la saison et le contexte', () => {
    const html = renderToStaticMarkup(<RecruitmentHeader name="Club Fictif" logo="/cdn/logo-fictif.png" competition="XYZ" seasonLabel="2026/27" fromCup inProgress />);
    expect(html).toMatch(/<h1[^>]*>Club Fictif<\/h1>/);
    expect(html.match(/<h1/g)).toHaveLength(1);
    for (const t of ['Recrutement', '2026/27', 'Coupe d\'Europe', 'Saison en cours']) expect(text(html)).toContain(t);
    expect(html).toContain('logo-fictif.png');
  });

  it('sans logo ni saison : écusson neutre, « Saison N/D », aucune image inventée', () => {
    const html = renderToStaticMarkup(<RecruitmentHeader name="Club Fictif" seasonLabel="" />);
    expect(html).not.toContain('<img');
    expect(text(html)).toContain('Saison N/D');
    expect(text(html)).not.toMatch(/Coupe d'Europe|Saison en cours/);
  });

  it('repères : effectifs par niveau dans l\'ordre des besoins, vivier, relevé au format français, erreur historique', () => {
    expect(needCounts(NEEDS)).toEqual([{ level: 'high', count: 1 }, { level: 'unknown', count: 1 }, { level: 'medium', count: 1 }, { level: 'low', count: 1 }]);
    const error = projectionError({ ...transfer, validation: { season: '2025-26', transfers: 975, maeIndex: 12.6 } } as unknown as TransferModel, true);
    const html = renderToStaticMarkup(<RecruitmentFacts leagueName="Ligue fictive" fromCup={false} formation={{ name: '4-3-3', matches: 9 }} needs={NEEDS}
      pool={14843} market={{ state: 'available', scrapedAt: '2026-11-04' }} error={error} />);
    const t = text(html);
    expect(t).toContain('Ligue fictive');
    expect(t).toContain('4-3-3');
    expect(t).toContain('9 matchs');
    expect(t).toContain('4 postes classés par le modèle');
    expect(t).toMatch(/14\s843/);
    expect(t).toContain('04/11/2026');
    expect(t).not.toContain('2026-11-04');
  });

  it('repères sans composition, sans vivier, sans validation : libellés explicites, jamais 0 ni valeur inventée', () => {
    const html = renderToStaticMarkup(<RecruitmentFacts leagueName="" fromCup formation={undefined} needs={[]} market={{ state: 'pastSeason' }} error={undefined} />);
    const t = text(html);
    expect(t).toContain('Sans composition');
    expect(t).toContain('aucun poste mesuré');
    expect(t).toContain('N/D');
    expect(t).not.toMatch(/\b0 poste/);
  });

  it('repère des valeurs de marché hors de l\'offre : la phrase d\'indisponibilité, aucune date de relevé', () => {
    const html = renderToStaticMarkup(<RecruitmentFacts leagueName="Ligue fictive" fromCup={false} needs={NEEDS}
      market={{ state: 'locked', message: 'Valeur, contrat et estimation : fonction indisponible pour le moment.' }} error={undefined} />);
    expect(text(html)).toContain('indisponible pour le moment');
    expect(text(html)).not.toMatch(/Relevé du|\d{2}\/\d{2}\/\d{4}/);
  });

  it('formatDay : date ISO en jour/mois/année ; valeur absente « – »', () => {
    expect(formatDay('2026-11-04')).toBe('04/11/2026');
    expect(formatDay('2026-11-04T08:00:00Z')).toBe('04/11/2026');
    expect(formatDay(null)).toBe('–');
    expect(formatDay(undefined)).toBe('–');
  });
});

// ============================================
// BESOINS
// ============================================

describe('Recrutement : besoins par poste', () => {
  it('une ligne par besoin, dans l\'ordre remis, avec le niveau, le titulaire, l\'indice actuel → projeté et le rang du moteur', () => {
    const order = [1, 2, 3, 0];
    const html = needsPanel(NEEDS, order, 1);
    const list = html.split('data-need-row').slice(1);
    expect(list).toHaveLength(4);
    expect(list.map(r => r.match(/data-need-level="(\w+)"/)?.[1])).toEqual(order.map(i => NEEDS[i].level));
    expect(list.map(r => /aria-pressed="true"/.test(r))).toEqual([true, false, false, false]);
    const first = text(list[0]);
    expect(first).toContain('Élian Marchetti');
    expect(first).toContain(`${displayIndex(48.4)} →`);
    expect(first).toContain(String(displayIndex(44.6)));
    expect(first).toContain('29e pct');
    expect(text(list[1])).toContain('non mesurable');
    expect(text(list[1])).not.toMatch(/\d+e pct/);
  });

  it('la légende définit les quatre niveaux avec les seuils du moteur (aucun seuil recalculé ici)', () => {
    const html = needsPanel(NEEDS, [1, 2, 3, 0], 1);
    expect(html).toContain('data-recruit="need-legend"');
    expect(NEED_LEGEND.map(l => l.level)).toEqual(['high', 'unknown', 'medium', 'low']);
    expect(NEED_LEGEND[0].text).toContain(`${100 - NEED_HIGH} %`);
    expect(NEED_LEGEND[2].text).toContain(`${100 - NEED_HIGH} et ${100 - NEED_MEDIUM} %`);
    expect(NEED_LEGEND[3].text).toContain(`${100 - NEED_MEDIUM} %`);
    for (const l of NEED_LEGEND) expect(text(html)).toContain(l.text);
    expect(text(html)).toContain('il ne garantit ni une faiblesse ni un résultat sportif');
  });

  it('sans composition exploitable : aucun besoin affiché, le poste se choisit à la main', () => {
    const html = needsPanel([], [], undefined);
    expect(html).not.toContain('data-need-row');
    expect(html).toContain('aria-label="Poste à pourvoir"');
    expect(html).toMatch(/aria-pressed="true"[^>]*>[^<]*(DC|Défenseur)/);
  });
});

// ============================================
// CONTRAINTES ET ORDRE
// ============================================

describe('Recrutement : contraintes actives et ordre', () => {
  const defaults = { ...DEFAULT_FILTERS, minMinutes: 450 };
  const has = { value: true, contract: true };

  it('réglage de départ : aucune puce ; le seuil abaissé d\'une saison en cours n\'est pas une contrainte', () => {
    expect(activeConstraints(defaults, defaults, has)).toEqual([]);
    expect(activeConstraints(DEFAULT_FILTERS, defaults, has).map(c => c.id)).toEqual(['minutes']);
  });

  it('une puce par contrainte modifiée, au format français ; la retirer remet la valeur de départ', () => {
    const filters = { ...defaults, minAge: 18, maxAge: 23, minMinutes: 1800, maxValue: 10_000_000, includeUnknownValue: true, contractWithinMonths: 12 };
    const chips = activeConstraints(filters, defaults, has);
    expect(chips.map(c => c.id)).toEqual(['age', 'minutes', 'budget', 'contract']);
    expect(chips[0].label).toBe('Âge 18–23 ans');
    expect(chips[1].label).toMatch(/^Minutes ≥ 1\s800$/);
    expect(chips[2].label).toContain('valeurs inconnues gardées');
    expect(chips[3].label).toBe('Contrat : fin ≤ 12 mois');
    expect(chips[0].patch).toEqual({ minAge: defaults.minAge, maxAge: defaults.maxAge });
    expect(chips[1].patch).toEqual({ minMinutes: 450 });
    expect(chips[2].patch).toEqual({ maxValue: undefined, includeUnknownValue: defaults.includeUnknownValue });
  });

  it('saison sans valeur ni contrat : budget et échéance ne sont pas annoncés comme actifs (le moteur les ignore)', () => {
    const filters = { ...defaults, maxValue: 10_000_000, contractWithinMonths: 12 };
    expect(activeConstraints(filters, defaults, { value: false, contract: false })).toEqual([]);
  });

  it('chaque ordre a sa phrase ; la colonne qui porte l\'ordre est annoncée (aria-sort), une seule à la fois', () => {
    const keys: SortKey[] = ['next', 'age', 'value', 'efficient'];
    for (const k of keys) expect(SORT_LABELS[k]).toBeTruthy();
    const html = table('table');
    expect(html.match(/aria-sort="/g)).toHaveLength(1);
    expect(html).toMatch(/<th[^>]*aria-sort="descending"[^>]*>[\s\S]*?Proj\./);
    const none = renderToStaticMarkup(<CandidateTable candidates={CANDIDATES} onSelect={() => {}} hasMarket hasComplements={false} fewMinutes={1200} sorted={null} width={WIDTHS.table} />);
    expect(none).not.toContain('aria-sort=');
  });
});

// ============================================
// LISTE DES CANDIDATS : INTÉGRITÉ
// ============================================

describe('Recrutement : liste des candidats', () => {
  it('le moteur fixe la liste : candidats du plus haut indice projeté au plus bas (témoin de la fixture)', () => {
    expect(CANDIDATES.length).toBeGreaterThanOrEqual(4);
    const next = CANDIDATES.map(c => c.forecast.next);
    expect(next).toEqual([...next].sort((a, b) => b - a));
  });

  it('tableau, tableau resserré et cartes : mêmes candidats, même ordre, même libellé', () => {
    const expected = CANDIDATES.map(candidateLabel);
    for (const layout of ['table', 'compact', 'cards'] as const) expect(labels(table(layout))).toEqual(expected);
  });

  it('chaque présentation montre les valeurs du moteur : indice actuel → projeté, gain, valeur', () => {
    for (const layout of ['table', 'compact', 'cards'] as const) {
      const list = rows(table(layout)).map(text);
      CANDIDATES.forEach((c, i) => {
        expect(list[i]).toContain(c.player.Player);
        expect(list[i]).toContain(String(displayIndex(c.forecast.next)));
        expect(list[i]).toContain(String(displayIndex(c.forecast.now)));
        expect(list[i].replace(/−/g, '-')).toContain(`${c.gain! > 0 ? '+' : ''}${Math.round(c.gain!)}`.replace(/^\+0$|^-0$/, '0'));
        expect(list[i]).toContain(euros(c.market?.value));
      });
    }
  });

  it('le tableau resserré retire la colonne d\'estimation (elle reste dans le dossier) ; les cartes la gardent', () => {
    expect(text(table('table'))).toContain('Estim.');
    expect(text(table('compact'))).not.toContain('Estim.');
    expect(table('compact')).toContain('data-density="compact"');
    expect(text(table('compact'))).toContain('l\'estimation statistique figure dans le dossier');
    const cards = table('cards');
    expect(cards).toContain('data-recruit="candidate-cards"');
    expect(cards.split('data-field="estimate"').length - 1).toBe(CANDIDATES.length);
    expect(cards).not.toContain('<table');
  });

  it('valeur absente : « – », âge inconnu dit en toutes lettres dans les cartes ; jamais 0 ni « undefined »', () => {
    const unknownAge = CANDIDATES.findIndex(c => c.player.Age == null), unpriced = CANDIDATES.findIndex(c => c.market?.value === undefined);
    expect(unknownAge).toBeGreaterThanOrEqual(0);
    expect(unpriced).toBeGreaterThanOrEqual(0);
    expect(formatEuros(undefined)).toBe('–');
    for (const layout of ['table', 'compact', 'cards'] as const) {
      const html = table(layout);
      expect(html).not.toMatch(/undefined|NaN/);
      expect(text(rows(html)[unpriced])).toContain('–');
    }
    expect(text(rows(table('cards'))[unknownAge])).toContain('Âge inconnu');
    expect(text(rows(table('table'))[unknownAge])).toContain('–');
  });

  it('saison sans valeurs de marché : aucune colonne ni champ de valeur ou d\'estimation', () => {
    const candidates = search(null).candidates;
    expect(candidates.map(candidateLabel)).toEqual(CANDIDATES.map(candidateLabel));
    for (const layout of ['table', 'cards'] as const) {
      const html = table(layout, candidates, false);
      expect(html).not.toMatch(/data-field="(value|estimate)"/);
      expect(text(html)).not.toMatch(/Valeur|Estim|€/);
    }
  });

  it('ligne du dossier ouvert annoncée (aria-current), ouverture au clavier : ligne focalisable ou bouton', () => {
    for (const layout of ['table', 'compact', 'cards'] as const) {
      const html = table(layout);
      expect(html.split('aria-current="true"').length - 1).toBe(1);
      expect(rows(html)[CANDIDATES.findIndex(c => c.player['Player ID'] === 'p1')]).toContain('aria-current="true"');
    }
    expect(table('table')).toMatch(/<tr[^>]*data-candidate-row[^>]*tabindex="0"/);
    expect(table('cards')).toMatch(/<button[^>]*data-candidate-row/);
  });

  it('présentation selon la largeur mesurée : cartes tant que la largeur est inconnue ou étroite', () => {
    const none = (width: number) => renderToStaticMarkup(
      <CandidateTable candidates={CANDIDATES} onSelect={() => {}} hasMarket hasComplements={false} fewMinutes={1200} width={width} />);
    expect(none(0)).toContain('data-recruit="candidate-cards"');
    expect(none(320)).toContain('data-recruit="candidate-cards"');
    expect(none(480)).toContain('data-density="compact"');
    expect(none(700)).toContain('data-density="comfortable"');
  });
});

// ============================================
// DOSSIER : VALEUR SELON LES DROITS
// ============================================

describe('Recrutement : dossier du candidat', () => {
  const pick = (list: Candidate[]) => list.find(x => x.player['Player ID'] === 'p1')!;
  const dossier = (c: Candidate, hasMarket: boolean) => renderToStaticMarkup(
    <CandidateDossier candidate={c} view={candidateView(c, { targetCompetition: 'AAA', transfer, hasMarket })} preset={preset} roleName="Défenseur relanceur"
      leagueName="Ligue fictive" targetCompetition="AAA" targetTier={1} transfer={transfer} fewMinutes={1200} />,
  );

  it('saison passée, compte qui reçoit les valeurs : « Saison passée », pas la phrase d\'indisponibilité', () => {
    const html = dossier(pick(search(null).candidates), false);
    expect(text(html)).toContain('Saison passée');
    expect(html).not.toContain('data-analysis="market-locked"');
  });

  it('propriétaire (aucune offre remise) : sept blocs, valeur et contrat affichés, nature de chaque bloc indiquée', () => {
    const html = dossier(pick(CANDIDATES), true);
    expect(html.match(/data-dossier-section="[A-G]"/g)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map(l => `data-dossier-section="${l}"`));
    expect(html).toMatch(/<h2[^>]*id="recruitment-dossier-title"[^>]*>Élian Marchetti<\/h2>/);
    expect(text(html)).toContain(euros(12_000_000));
    expect(text(html)).toContain(euros(9_500_000));
    expect(text(html)).toContain('06/2027');
    for (const source of ['observed', 'model', 'market']) expect(html).toContain(`data-source="${source}"`);
    expect(html).not.toContain('data-analysis="market-locked"');
    expect(text(html)).toContain('elle ne garantit pas un résultat sportif');
  });

  it('compte sans le droit sur les valeurs de marché : phrase d\'indisponibilité, ni valeur, ni estimation, ni contrat', () => {
    // Sans ce droit, le relevé n'est pas demandé au serveur : le moteur travaille sans marché (seasonMarket null)
    setEntitlements(entitlements('pro', ['market.values', 'recruitment.use'], { 'teams.analyze': true }));
    const html = dossier(pick(search(null).candidates), false);
    expect(html).toContain('data-analysis="market-locked"');
    expect(html).toContain('data-source="restricted"');
    expect(text(html)).toContain('indisponible pour le moment');
    expect(text(html)).not.toContain('Saison passée');
    expect(text(html)).not.toMatch(/€|06\/2027|Transfermarkt/);
  });
});

// ============================================
// DROITS : VUE INDISPONIBLE, PROPRIÉTAIRE
// ============================================

describe('Recrutement : fonction indisponible', () => {
  const view = () => renderToStaticMarkup(<RecruitmentUnavailable onOpenTeamAnalysis={() => {}} />);

  it.each(['free', 'pro'] as const)('offre %s, droit non confirmé : indisponible pour le moment, aucune offre proposée, aucune donnée', plan => {
    setEntitlements(entitlements(plan, ['market.values', 'recruitment.use'], { 'teams.analyze': true }));
    expect(can('recruitment.use')).toBe(false);
    const html = view(), t = text(html);
    expect(html).toMatch(/<h1[^>]*>Recrutement<\/h1>/);
    expect(html).toMatch(/<h2[^>]*role="status"[^>]*>Recrutement : fonction indisponible pour le moment\.<\/h2>/);
    expect(t).toContain('changer d\'offre ne la rend pas disponible');
    expect(t).toContain('Aucune donnée de recrutement n\'est chargée');
    expect(t).not.toMatch(/Passer à|incluse dans l'offre|offre Pro\b(?! )|Transfermarkt|€/);
    expect(html).not.toMatch(/data-need-row|data-candidate-row|<table/);
    expect(t).toContain(`Offre ${plan === 'pro' ? 'Pro' : 'Free'}`);
  });

  it('fonction simplement absente de l\'offre (aucune retenue) : la phrase de l\'offre, sans promesse supplémentaire', () => {
    setEntitlements(entitlements('free', []));
    const t = text(view());
    expect(t).toContain('Recrutement : fonction incluse dans l\'offre Pro, absente de l\'offre Free.');
    expect(t).not.toContain('changer d\'offre ne la rend pas disponible');
  });

  it('sans bouton d\'Analyse d\'équipe quand le compte ne la reçoit pas ; le lien du compte reste', () => {
    setEntitlements(entitlements('free', ['recruitment.use']));
    const html = renderToStaticMarkup(<RecruitmentUnavailable />);
    expect(text(html)).not.toContain('Ouvrir l\'Analyse d\'équipe');
    expect(html).toMatch(/<a[^>]*href="\/compte"[^>]*>Voir mon compte<\/a>/);
  });

  it('navigation : une fonction qu\'aucune offre n\'ouvre n\'est jamais annoncée « offre Pro »', () => {
    const item = { feature: 'recruitment.use' as const };
    expect(lockedHint(item, 'Pro', ['recruitment.use'])).toBe('indisponible pour le moment');
    expect(lockedHint(item, 'Pro', [])).toBe('offre Pro');
    expect(lockedHint(item, null, [])).toBe('hors de votre offre');
    expect(lockedHint(item, null, ['market.values'])).toBe('hors de votre offre');
  });

  it('propriétaire (aucune offre remise) : la fonction reste ouverte et la page s\'affiche avec son choix d\'équipe', () => {
    expect(can('recruitment.use')).toBe(true);
    expect(can('market.values')).toBe(true);
    const html = renderToStaticMarkup(<RecruitmentPage playerData={[]} teamStats={[]} />);
    expect(html).toMatch(/<h1[^>]*>Recrutement<\/h1>/);
    expect(text(html)).toContain('Choisissez une équipe');
    expect(html).not.toContain('data-recruit="unavailable"');
  });
});

// ============================================
// TEXTE LISIBLE ET COULEURS
// ============================================

describe('Recrutement : sources', () => {
  const dir = new URL('.', import.meta.url).pathname;
  const files = [
    ...readdirSync(dir).filter(f => f.endsWith('.tsx') && !f.endsWith('.test.tsx')).map(f => dir + f),
    dir + '../RecruitmentPanel.tsx', dir + '../RecruitmentPage.tsx',
  ];

  it('aucun texte sous 12 px ni couleur écrite à la main dans les composants du Recrutement', () => {
    expect(files.length).toBeGreaterThanOrEqual(13);
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toMatch(/text-2xs|text-\[(8|9|10|11)px\]|fontSize:\s*(8|9|10|11)\b/);
      expect(source, file).not.toMatch(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![0-9a-zA-Z_-])|rgba?\(/);
    }
  });

  it('le cuivre ne code pas une performance : aucune classe d\'accent sur un indice, un gain ou un niveau de besoin', () => {
    const shared = readFileSync(dir + 'shared.tsx', 'utf8');
    const levels = shared.slice(shared.indexOf('export const NEED_LABELS'), shared.indexOf('export const NEED_LEGEND'));
    expect(levels.length).toBeGreaterThan(50);
    expect(levels).not.toMatch(/accent/);
  });
});
