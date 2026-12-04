/**
 * Recrutement (phase 5C.5B.1) : tableau des candidats porté par TanStack Table, ajustement des colonnes à la
 * largeur, en-têtes qui demandent un ordre existant, choix des colonnes, un seul arrêt de tabulation, tranche
 * d'âge, aides au clic, nuage. Les candidats sortent du moteur réel (searchCandidates) sur des joueurs fictifs :
 * le tableau ne trie ni ne filtre, ces tests le vérifient.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PlayerData } from '../../types';
import type { AgeCurves, MarketValues, TransferModel } from '../../services/dataLoader';
import type { RolePreset } from '../../utils/rolePresets';
import { Candidate, DEFAULT_FILTERS, Models, Target, displayIndex, searchCandidates } from '../../utils/recruitment';
import { rovingIndex } from '../../utils/rowKeys';
import { HelpTip } from '../ui/Popover';
import AgeRange, { clampRange, trackTarget } from './AgeRange';
import CandidateTable, { PAGE_SIZE, candidateLabel } from './CandidateTable';
import {
  COLUMN_WIDTH, CandidateColumnId, CandidateOrder, ORDER_DIRECTION, availableColumns, fitCandidateColumns, orderLabel,
} from './candidateColumns';
import { HIDEABLE_COLUMNS, parseHiddenColumns } from './columnPrefs';
import SearchControls, { SORT_LABELS, SortKey, orderColumn, orderPatch, resetConstraints } from './SearchControls';
import ValueScatter from './ValueScatter';

// ============================================
// DONNÉES FICTIVES
// ============================================

const NAMES = ['Élian Marchetti', 'Noé Valcourt', 'Sacha Brémont', 'Ilan Dervaux', 'Timéo Lascaux', 'Maël Orsini', 'Loïs Tavernier', 'Yanis Corbeau'];
const player = (i: number): PlayerData => ({
  'Player ID': `p${i}`, Player: i < NAMES.length ? NAMES[i] : `${NAMES[i % NAMES.length]} ${i}`, 'Team ID': `club-${i % 4}`,
  Team: i % 2 ? 'Union Imaginaire' : 'Club Fictif', Competition: 'BBB', League: 'Ligue seconde fictive', 'League tier': 2, Position: 'CB',
  Age: i === 2 ? undefined : 19 + (i * 7) % 14, 'Matches played': 25, 'Minutes played': 1500 + i * 10, 'A pct': 95 - i * 2, 'B pct': 90 - (i * 3) % 40,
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
const POOL = Array.from({ length: 30 }, (_, i) => player(i));
const MARKET: MarketValues = {
  scrapedAt: '2026-11-04',
  players: new Map(POOL.filter((_, i) => i % 5 !== 3).map((p, i) => [p['Player ID']!, { value: 500_000 + ((i * 37) % 23) * 400_000, contract: '2029-06-30', estimated: 900_000 + i * 150_000 }])),
};
const BASELINE = 55;
const CANDIDATES: Candidate[] = searchCandidates({
  pool: POOL, preset, target, models, baseline: BASELINE, filters: { ...DEFAULT_FILTERS, minMinutes: 900 }, market: MARKET, asOf: new Date('2026-12-01T00:00:00Z'), limit: 100,
}).candidates;

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, '\'').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const rows = (html: string) => html.split('data-candidate-row').slice(1);
const labels = (html: string) => rows(html).map(r => r.match(/aria-label="([^"]+)"/)?.[1].replace(/&#x27;/g, '\''));
const headers = (html: string) => [...html.matchAll(/<th[^>]*data-column="([a-z]+)"/g)].map(m => m[1]);
const render = (props: Partial<React.ComponentProps<typeof CandidateTable>> = {}) => renderToStaticMarkup(
  <CandidateTable candidates={CANDIDATES} selectedId={String(CANDIDATES[0].player['Player ID'])} onSelect={() => {}} onOrder={() => {}} incumbentNext={BASELINE}
    hasMarket hasComplements={false} fewMinutes={1200} sorted={{ column: 'projection', direction: 'descending' }} width={900} {...props} />,
);

// ============================================
// AJUSTEMENT DES COLONNES À LA LARGEUR
// ============================================

describe('Recrutement : colonnes selon la largeur de la liste', () => {
  const all = (hasMarket: boolean, hasComplements: boolean) => availableColumns(hasMarket, hasComplements).map(c => c.id as CandidateColumnId);
  const total = (ids: CandidateColumnId[], compact: boolean) => ids.reduce((sum, id) => sum + COLUMN_WIDTH[id] - (compact ? (id === 'player' ? 32 : id === 'signals' ? 36 : 0) : 0), 0);

  it('colonnes disponibles : valeur et estimation seulement avec les valeurs de marché, complémentarité seulement avec un partenaire', () => {
    expect(all(true, true)).toEqual(['player', 'age', 'club', 'projection', 'gain', 'value', 'estimate', 'complement', 'signals']);
    expect(all(false, false)).toEqual(['player', 'age', 'club', 'projection', 'gain', 'signals']);
    expect(all(true, false)).not.toContain('complement');
  });

  it('largeur inconnue ou étroite : cartes ; large : tout le tableau', () => {
    expect(fitCandidateColumns(0, all(true, true)).layout).toBe('cards');
    expect(fitCandidateColumns(320, all(true, true)).layout).toBe('cards');
    expect(fitCandidateColumns(1000, all(true, true))).toMatchObject({ layout: 'table', compact: false, dropped: [] });
  });

  it('la place manque : le club passe sous le nom, puis la présentation se resserre, puis l\'estimation reste au dossier', () => {
    const wanted = all(true, true);
    expect(fitCandidateColumns(726, wanted)).toMatchObject({ layout: 'table', compact: false, dropped: ['club'] });
    expect(fitCandidateColumns(620, wanted)).toMatchObject({ layout: 'table', compact: true, dropped: ['club'] });
    expect(fitCandidateColumns(566, wanted)).toMatchObject({ layout: 'table', compact: true, dropped: ['club', 'estimate'] });
    expect(fitCandidateColumns(566, wanted).columns).toEqual(['player', 'age', 'projection', 'gain', 'value', 'complement', 'signals']);
  });

  it('non-régression : à 1 536 px (liste de 790 px), valeurs de marché et complémentarité ne font plus déborder le tableau', () => {
    // Avant la phase 5C.5B.1 la colonne du club suivait la largeur de l'écran : elle s'affichait dès 1 536 px, dans une
    // liste de 790 px où les neuf colonnes en demandent davantage (défilement horizontal confirmé dans le navigateur).
    const fit = fitCandidateColumns(790, all(true, true));
    expect(fit.layout).toBe('table');
    expect(fit.dropped).toEqual(['club']);
    expect(total(fit.columns, fit.compact)).toBeLessThanOrEqual(790);
  });

  it('jamais plus de colonnes que de place : toutes largeurs, toutes saisons, tous choix de colonnes', () => {
    const subsets = (ids: CandidateColumnId[]) => [[], ['age'], ['gain', 'signals'], ['club'], ['estimate', 'value'], HIDEABLE_COLUMNS].map(hidden => ids.filter(id => !hidden.includes(id)));
    for (const [market, complements] of [[true, true], [true, false], [false, true], [false, false]] as const) {
      for (const wanted of subsets(all(market, complements))) {
        for (let width = 0; width <= 1700; width += 7) {
          const fit = fitCandidateColumns(width, wanted);
          if (fit.layout === 'cards') continue;
          expect(total(fit.columns, fit.compact), `${width}px`).toBeLessThanOrEqual(width);
          expect([...fit.columns, ...fit.dropped].sort()).toEqual([...wanted].sort());
          expect(fit.columns).toContain('player');
          expect(fit.columns).toContain('projection');
        }
      }
    }
  });

  it('une colonne retirée par l\'utilisateur libère de la place pour les autres', () => {
    const wanted = all(true, true).filter(id => id !== 'complement' && id !== 'signals');
    expect(fitCandidateColumns(726, wanted).dropped).toEqual([]);
  });
});

// ============================================
// EN-TÊTES ET ORDRE
// ============================================

describe('Recrutement : en-têtes du tableau et ordre', () => {
  const ORDERS: CandidateOrder[] = ['projection', 'age', 'value', 'complement'];

  it('un en-tête ne demande jamais un ordre nouveau : chacun règle une préférence existante, dans son sens existant', () => {
    expect(orderPatch('projection')).toEqual({ sort: 'next', preferComplement: false });
    expect(orderPatch('age')).toEqual({ sort: 'age', preferComplement: false });
    expect(orderPatch('value')).toEqual({ sort: 'value', preferComplement: false });
    expect(orderPatch('complement')).toEqual({ preferComplement: true });
    for (const order of ORDERS) {
      const patch = orderPatch(order);
      if (patch.sort) expect(Object.keys(SORT_LABELS)).toContain(patch.sort);
      expect(orderColumn(patch.sort ?? 'next', patch.preferComplement)).toEqual({ column: order, direction: ORDER_DIRECTION[order] });
      expect(orderLabel(order)).toBeTruthy();
    }
    expect(orderLabel('projection')).toBe(SORT_LABELS.next);
    expect(orderLabel('age')).toBe(SORT_LABELS.age);
    expect(orderLabel('value')).toBe(SORT_LABELS.value);
  });

  it('« efficients d\'abord » n\'a pas de colonne ; la complémentarité l\'emporte sur le choix d\'ordre', () => {
    expect(orderColumn('efficient', false)).toBeNull();
    for (const sort of ['next', 'age', 'value', 'efficient'] as SortKey[]) expect(orderColumn(sort, true)?.column).toBe('complement');
  });

  it('boutons d\'en-tête : seulement sur les colonnes qui portent un ordre existant, la colonne courante est annoncée', () => {
    const html = render({ hasComplements: true });
    const buttons = [...html.matchAll(/<th[^>]*data-column="([a-z]+)"[^>]*>\s*<button[^>]*class="sv-th-sort"[^>]*>/g)].map(m => m[1]);
    expect(buttons).toEqual(['age', 'projection', 'value', 'complement']);
    expect(html.match(/aria-sort="/g)).toHaveLength(1);
    expect(html).toMatch(/<th[^>]*data-column="projection"[^>]*aria-sort="descending"/);
    expect(html.match(/class="sv-th-sort"[^>]*aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toContain('Projection : ordonner par projection chez nous, de la plus haute à la plus basse');
  });

  it('sans gestionnaire d\'ordre, les en-têtes restent de simples libellés', () => {
    const html = render({ onOrder: undefined });
    expect(html).not.toContain('sv-th-sort');
    expect(html).toMatch(/<th[^>]*data-column="projection"[^>]*aria-sort="descending"/);
  });

  it('le tableau ne trie rien : quel que soit l\'ordre annoncé, les lignes sortent dans l\'ordre reçu', () => {
    const expected = CANDIDATES.slice(0, PAGE_SIZE).map(candidateLabel);
    for (const column of ORDERS) {
      expect(labels(render({ sorted: { column, direction: ORDER_DIRECTION[column] }, hasComplements: true }))).toEqual(expected);
    }
    const reversed = [...CANDIDATES].reverse();
    expect(labels(render({ candidates: reversed, selectedId: undefined }))).toEqual(reversed.slice(0, PAGE_SIZE).map(candidateLabel));
  });
});

// ============================================
// CHOIX DES COLONNES
// ============================================

describe('Recrutement : choix des colonnes', () => {
  it('colonnes retirées : absentes du tableau, le joueur et la projection restent ; les cartes gardent tout', () => {
    const html = render({ hiddenColumns: ['gain', 'signals', 'estimate'] });
    expect(headers(html)).toEqual(['player', 'age', 'club', 'projection', 'value']);
    expect(text(html)).toContain('Colonnes (5/8)');
    const cards = render({ hiddenColumns: ['gain', 'signals', 'estimate'], width: 320 });
    expect(cards.split('data-field="gain"').length - 1).toBe(PAGE_SIZE);
    expect(cards.split('data-field="estimate"').length - 1).toBe(PAGE_SIZE);
  });

  it('retirer une colonne ne change ni les lignes ni leurs valeurs', () => {
    const full = rows(render()).map(text);
    const fewer = rows(render({ hiddenColumns: ['age', 'club'] })).map(text);
    expect(labels(render({ hiddenColumns: ['age', 'club'] }))).toEqual(labels(render()));
    CANDIDATES.slice(0, PAGE_SIZE).forEach((c, i) => {
      for (const list of [full, fewer]) {
        expect(list[i]).toContain(c.player.Player);
        expect(list[i]).toContain(`${displayIndex(c.forecast.now)} → ${displayIndex(c.forecast.next)}`);
      }
    });
  });

  it('préférence enregistrée : seules les colonnes retirables connues sont relues', () => {
    expect(parseHiddenColumns(null)).toEqual([]);
    expect(parseHiddenColumns('pas du json')).toEqual([]);
    expect(parseHiddenColumns('{"age":true}')).toEqual([]);
    expect(parseHiddenColumns('["signals","player","projection","inconnue","age"]')).toEqual(['age', 'signals']);
    expect(HIDEABLE_COLUMNS).not.toContain('player');
    expect(HIDEABLE_COLUMNS).not.toContain('projection');
  });

  it('le menu fermé n\'ajoute aucun texte à la page ; le bouton s\'annonce comme ouvrant un panneau', () => {
    const html = render();
    expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*data-recruit="columns-button"|<button[^>]*data-recruit="columns-button"[^>]*aria-haspopup="dialog"/);
    expect(html).not.toContain('data-recruit="columns-menu"');
    expect(text(html)).not.toContain('toujours affichée');
  });
});

// ============================================
// LIGNES : SÉLECTION, CLAVIER, AFFICHAGE PAR 20
// ============================================

describe('Recrutement : lignes du tableau', () => {
  it('un seul arrêt de tabulation pour toute la liste : le dossier ouvert, sinon la première ligne', () => {
    for (const width of [900, 480, 320]) {
      const third = String(CANDIDATES[2].player['Player ID']);
      const html = render({ selectedId: third, width });
      const tabbable = rows(html).map(r => /tabindex="0"/.test(r.split('>')[0]));
      expect(tabbable.filter(Boolean)).toHaveLength(1);
      expect(tabbable[2]).toBe(true);
      expect(rows(html)[2].split('>')[0]).toContain('aria-current="true"');
      expect(rows(html).filter(r => /tabindex="-1"/.test(r.split('>')[0]))).toHaveLength(PAGE_SIZE - 1);
      const none = render({ selectedId: undefined, width });
      expect(rows(none)[0].split('>')[0]).toContain('tabindex="0"');
      expect(none).not.toContain('aria-current="true"');
    }
  });

  it('parcours au clavier : flèches, Début et Fin, bornés aux lignes affichées ; les autres touches ne déplacent rien', () => {
    expect(rovingIndex('ArrowDown', 0, 20)).toBe(1);
    expect(rovingIndex('ArrowDown', 19, 20)).toBe(19);
    expect(rovingIndex('ArrowUp', 0, 20)).toBe(0);
    expect(rovingIndex('ArrowUp', 5, 20)).toBe(4);
    expect(rovingIndex('Home', 12, 20)).toBe(0);
    expect(rovingIndex('End', 3, 20)).toBe(19);
    expect(rovingIndex('Enter', 3, 20)).toBeNull();
    expect(rovingIndex('a', 3, 20)).toBeNull();
    expect(rovingIndex('ArrowDown', 0, 0)).toBeNull();
  });

  it('20 lignes d\'abord, le reste à la demande ; un candidat ouvert plus bas dans la liste reste affiché', () => {
    expect(CANDIDATES.length).toBeGreaterThan(PAGE_SIZE + 3);
    const html = render();
    expect(rows(html)).toHaveLength(PAGE_SIZE);
    expect(text(html)).toContain(`Afficher ${Math.min(PAGE_SIZE, CANDIDATES.length - PAGE_SIZE)} de plus`);
    const rank = PAGE_SIZE + 2;
    const lower = render({ selectedId: String(CANDIDATES[rank].player['Player ID']) });
    expect(rows(lower)).toHaveLength(rank + 1);
    expect(labels(lower)).toEqual(CANDIDATES.slice(0, rank + 1).map(candidateLabel));
    expect(rows(lower)[rank]).toContain('aria-current="true"');
  });

  it('le tableau dit comment le parcourir aux lecteurs d\'écran', () => {
    expect(text(render())).toContain('Flèches haut et bas pour parcourir les candidats, Entrée pour ouvrir le dossier.');
    expect(render({ width: 320 })).toContain('aria-describedby="recruitment-candidates-keys"');
  });
});

// ============================================
// CONTRAINTES : TRANCHE D'ÂGE, AIDES
// ============================================

describe('Recrutement : tranche d\'âge et aides', () => {
  it('les deux poignées ne se croisent pas : le minimum s\'arrête sur le maximum, et inversement', () => {
    expect(clampRange(30, 25, 16, 40, 'low')).toEqual([25, 25]);
    expect(clampRange(20, 18, 16, 40, 'high')).toEqual([20, 20]);
    expect(clampRange(21, 21, 16, 40, 'low')).toEqual([21, 21]);
    expect(clampRange(2, 30, 16, 40, 'low')).toEqual([16, 30]);
    expect(clampRange(18, 99, 16, 40, 'high')).toEqual([18, 40]);
    expect(clampRange(Number.NaN, 30, 16, 40, 'low')).toEqual([16, 30]);
  });

  it('clic sur la piste : la poignée la plus proche va à l\'âge visé, sans glisser', () => {
    expect(trackTarget(0, 20, 30, 16, 40)).toEqual({ value: 16, thumb: 'low' });
    expect(trackTarget(1, 20, 30, 16, 40)).toEqual({ value: 40, thumb: 'high' });
    expect(trackTarget(0.5, 20, 30, 16, 40)).toEqual({ value: 28, thumb: 'high' });
    expect(trackTarget(0.25, 20, 30, 16, 40)).toEqual({ value: 22, thumb: 'low' });
    expect(trackTarget(0.1, 25, 25, 16, 40).thumb).toBe('low');
    expect(trackTarget(0.9, 25, 25, 16, 40).thumb).toBe('high');
  });

  it('deux curseurs natifs nommés, mêmes champs et mêmes bornes que le filtre ; la tranche est écrite', () => {
    const html = renderToStaticMarkup(<AgeRange min={16} max={40} value={[18, 23]} onCommit={() => {}} />);
    const inputs = html.match(/<input[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(2);
    for (const [input, name, label, value] of [[inputs[0], 'minAge', 'Âge minimum', '18'], [inputs[1], 'maxAge', 'Âge maximum', '23']]) {
      for (const attribute of ['type="range"', `name="${name}"`, `aria-label="${label}"`, 'min="16"', 'max="40"', 'step="1"', `value="${value}"`]) expect(input).toContain(attribute);
    }
    expect(html).toContain('aria-valuetext="18 ans"');
    expect(text(html)).toContain('18 – 23 ans');
    expect(html).not.toContain('type="number"');
  });

  it('contrôles de recherche : aides au clic nommées, plus de champ numérique pour l\'âge, mêmes autres champs', () => {
    const defaults = { ...DEFAULT_FILTERS, minMinutes: 450 };
    const html = renderToStaticMarkup(
      <SearchControls filters={{ ...defaults, minAge: 18, maxAge: 23 }} defaults={defaults} onFilters={() => {}} sort="next" onSort={() => {}}
        preferComplement={false} onPreferComplement={() => {}} hasComplements={false} hasValue hasContract hasTransferModel />);
    expect(html).toContain('aria-label="Aide : contraintes"');
    expect(html).toContain('aria-label="Aide : préférences"');
    expect(html).not.toContain('data-tip=');
    for (const name of ['minAge', 'maxAge', 'minMinutes', 'leagues', 'maxValue', 'contract', 'sort', 'preferComplement']) expect(html).toContain(`name="${name}"`);
    expect(text(html)).toContain('Âge 18–23 ans');
    expect(resetConstraints(defaults)).toEqual({ ...defaults, maxValue: undefined, contractWithinMonths: undefined });
  });

  it('aide au clic : un bouton nommé qui annonce son panneau ; le texte n\'est rendu qu\'à l\'ouverture', () => {
    const html = renderToStaticMarkup(<HelpTip text="Texte de l'aide" label="gain central" />);
    expect(html).toMatch(/^<button[^>]*type="button"/);
    expect(html).toContain('aria-label="Aide : gain central"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('Texte de l');
    expect(renderToStaticMarkup(<HelpTip text="x" />)).toContain('aria-label="Aide"');
  });
});

// ============================================
// NUAGE VALEUR / PERFORMANCE
// ============================================

describe('Recrutement : nuage valeur-performance', () => {
  const priced = CANDIDATES.filter(c => c.market?.value);
  const unpriced = CANDIDATES.find(c => !c.market?.value)!;
  const scatter = (selectedId?: string, withBaseline = true) => renderToStaticMarkup(
    <ValueScatter candidates={CANDIDATES} baseline={withBaseline ? BASELINE : undefined} baselineName={withBaseline ? 'Titulaire Fictif' : undefined} selectedId={selectedId} onPick={() => {}} />);

  it('le graphique est une image décrite ; ses données sont offertes en tableau, fermé par défaut', () => {
    const html = scatter();
    expect(priced.length).toBeGreaterThan(5);
    expect(unpriced).toBeTruthy();
    expect(html).toMatch(new RegExp(`role="img"[^>]*aria-label="Nuage de ${priced.length} candidats`));
    expect(html).toContain('tableau sous le graphique');
    expect(html).toMatch(/<details[^>]*data-recruit="scatter-data"/);
    expect(html).not.toMatch(/<details[^>]*open/);
    expect(text(html)).toContain(`Données du nuage en tableau (${priced.length} candidats)`);
    expect(text(html)).toContain(`${CANDIDATES.length - priced.length} candidat`);
  });

  it('dossier ouvert : ligne de lecture avec les valeurs de la liste (valeur, projection, gain)', () => {
    const c = priced[1];
    const html = scatter(String(c.player['Player ID']));
    const readout = text(html.slice(html.indexOf('data-recruit="scatter-readout"'), html.indexOf('</p>', html.indexOf('data-recruit="scatter-readout"'))));
    expect(readout).toContain(c.player.Player);
    expect(readout).toContain(`projection ${displayIndex(c.forecast.next)}`);
    const gain = displayIndex(c.forecast.next) - displayIndex(BASELINE);
    expect(readout.replace(/−/g, '-')).toContain(`${gain > 0 ? '+' : ''}${gain}`.replace(/^\+0$/, '0'));
    expect(text(html)).toContain('Dossier ouvert');
  });

  it('dossier ouvert sans valeur connue : dit absent du nuage, jamais placé à zéro', () => {
    const html = scatter(String(unpriced.player['Player ID']));
    expect(text(html)).toContain(`${unpriced.player.Player} · projection ${displayIndex(unpriced.forecast.next)} · sans valeur connue, absent du nuage`);
  });

  it('sans titulaire de référence : ni zone, ni gain, ni légende du titulaire', () => {
    const html = scatter(String(priced[0].player['Player ID']), false);
    expect(text(html)).not.toContain('au-dessus du titulaire');
    expect(text(html)).not.toContain('vs titulaire');
  });
});
