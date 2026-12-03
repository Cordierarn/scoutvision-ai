/** Rendu statique des composants de la Base joueurs (joueurs, clubs et compétitions fictifs) */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PlayerData } from '../../types';
import { ActiveFilters } from './ActiveFilters';
import { ColumnPicker, panelPlacement } from './ColumnPicker';
import { FilterSheet } from './FilterSheet';
import { Missing, PlayerRow, PlayerRowProps, formatFr } from './PlayerRow';

const row = (o: Record<string, unknown>) => o as unknown as PlayerData;
const noop = () => {};

describe('ColumnPicker', () => {
  const label = (k: string) => ({ Goals: 'Buts', 'Contract expires': 'Fin de contrat', 'Minutes played': 'Minutes jouées', Rating: 'Note' }[k] ?? k);
  const render = (selected: string[], extra: Partial<React.ComponentProps<typeof ColumnPicker>> = {}) => renderToStaticMarkup(
    <ColumnPicker metricKeys={['Minutes played', 'Goals', 'xG', 'xA', 'Rating']} selected={selected} lockedCount={2} max={8} isDefault={false}
      label={label} onToggle={noop} onReset={noop} defaultOpen {...extra} />);

  it('fermé : bouton nommé, nombre de colonnes affichées, panneau absent', () => {
    const html = render(['Rating'], { defaultOpen: false });
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain(', 3 affichées');
    expect(html).not.toContain('role="dialog"');
  });

  it('ouvert : recherche reliée à la liste, options cochées, familles nommées', () => {
    const html = render(['Rating', 'Minutes played']);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Colonnes du tableau"');
    expect(html).toMatch(/role="combobox"[^>]*aria-controls=|aria-controls=[^>]*role="combobox"/);
    expect(html).toContain('role="listbox"');
    expect(html).toContain('aria-multiselectable="true"');
    expect(html).toContain('2 sur 8');
    expect(html).toContain('Contexte');
    expect(html.match(/role="option"/g)).toHaveLength(6);
    // Note et Minutes jouées choisies, xG et xA toujours affichées : quatre options cochées
    expect(html.match(/aria-selected="true"/g)).toHaveLength(4);
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(2);
    expect(html).toContain('toujours');
    expect(html).toContain('role="status"');
  });

  it('maximum atteint : expliqué, les colonnes non choisies sont indisponibles', () => {
    const html = render(['Rating', 'Minutes played'], { max: 2 });
    expect(html).toContain('Maximum atteint (2)');
    // xG, xA (verrouillées) et les deux colonnes non choisies
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(4);
  });

  it('retour aux colonnes par défaut : désactivé quand elles le sont déjà', () => {
    expect(render(['Minutes played', 'Rating'], { isDefault: true })).toMatch(/<button[^>]*disabled=""[^>]*>.*?Par défaut/s);
    expect(render(['Rating'])).not.toMatch(/<button[^>]*disabled=""[^>]*>[^<]*(<svg.*?<\/svg>)?\s*Par défaut/s);
  });
});

describe('panelPlacement (non-régression : panneau des colonnes hors de l\'écran sous 640 px)', () => {
  it('aligné à droite du bouton quand la place existe', () => {
    expect(panelPlacement({ left: 1100, right: 1220 }, 1440)).toBe('end');
    expect(panelPlacement({ left: 216, right: 336 }, 1440)).toBe('end');
  });
  it('bouton revenu à gauche : aligné à gauche, ou sur toute la largeur d\'un téléphone', () => {
    expect(panelPlacement({ left: 143, right: 262 }, 768)).toBe('start');
    expect(panelPlacement({ left: 143, right: 262 }, 390)).toBe('full');
    expect(panelPlacement({ left: 143, right: 260 }, 320)).toBe('full');
  });
});

describe('ActiveFilters', () => {
  it('rien sans filtre actif', () => {
    expect(renderToStaticMarkup(<ActiveFilters filters={[]} onReset={noop} />)).toBe('');
  });

  it('liste nommée de puces retirables et un seul bouton de remise à zéro', () => {
    const html = renderToStaticMarkup(<ActiveFilters onReset={noop} filters={[
      { id: 'search', label: 'Recherche : « alp »', removeLabel: 'Effacer la recherche', onRemove: noop },
      { id: 'c1', label: 'xG ≥ 5', removeLabel: 'Retirer la condition xG', onRemove: noop },
    ]} />);
    expect(html).toContain('Filtres actifs');
    expect(html).toMatch(/<ul[^>]*aria-labelledby="filtres-actifs"/);
    expect(html.match(/<li/g)).toHaveLength(2);
    expect(html).toContain('aria-label="Effacer la recherche"');
    expect(html).toContain('aria-label="Retirer la condition xG"');
    expect(html.match(/Tout effacer/g)).toHaveLength(1);
  });
});

describe('FilterSheet', () => {
  it('fermé : rien', () => {
    expect(renderToStaticMarkup(<FilterSheet open={false} onClose={noop} resultCount={3}><p>contenu</p></FilterSheet>)).toBe('');
  });

  it('écran large : panneau dans la page, sans boîte de dialogue', () => {
    const html = renderToStaticMarkup(<FilterSheet open onClose={noop} resultCount={3} forceSheet={false}><p>contenu</p></FilterSheet>);
    expect(html).toContain('sv-panel');
    expect(html).not.toContain('<dialog');
    expect(html).toContain('contenu');
  });

  it('écran étroit : boîte de dialogue nommée, fermeture de 44 px, bouton qui annonce le nombre de résultats', () => {
    const html = renderToStaticMarkup(<FilterSheet open onClose={noop} resultCount={1234} forceSheet><p>contenu</p></FilterSheet>);
    expect(html).toMatch(/<dialog[^>]*aria-label="Filtres"/);
    expect(html).toContain('aria-label="Fermer les filtres"');
    expect(html).toContain('w-11 h-11');
    expect(html).toMatch(/Afficher 1\s234 joueurs/);
    expect(renderToStaticMarkup(<FilterSheet open onClose={noop} resultCount={1} forceSheet><p /></FilterSheet>)).toContain('Afficher 1 joueur<');
    expect(renderToStaticMarkup(<FilterSheet open onClose={noop} resultCount={0} forceSheet><p /></FilterSheet>)).toContain('Afficher 0 joueur<');
  });
});

describe('PlayerRow', () => {
  const full = row({ 'Player ID': 'p1', 'Team ID': 't1', Player: 'Alban Testard', Team: 'Club Fictif A', Competition: 'AAA', League: 'AAA 2026-27', Position: 'ST', Age: 24,
    'Passport country': 'FRA', 'Market value': 2500000, 'Minutes played': 1234, 'Contract expires': '2028-06-30', xG: 0, xA: 3.456, Rating: 7.123, 'Rating pct': 81.6, 'Pass accuracy, %': 84.25, Goals: 9 });
  const props = (over: Partial<PlayerRowProps> = {}): PlayerRowProps => ({
    player: full, watched: false, selected: false, tabStop: false, multiSeason: false, showContract: true, showMinutes: true,
    statColumns: ['xG', 'xA', 'Rating', 'Goals', 'Pass accuracy, %'], integerColumns: new Set(['Goals']), sortField: 'Minutes played',
    onOpen: noop, onToggleWatch: noop, onFocusRow: noop, ...over,
  });
  const render = (over: Partial<PlayerRowProps> = {}) => renderToStaticMarkup(<table><tbody><PlayerRow {...props(over)} /></tbody></table>);

  it('identité : nom, nationalité, club et compétition lisibles ; la première cellule est l\'en-tête de ligne', () => {
    const html = render();
    expect(html).toMatch(/<td role="rowheader"/);
    expect(html).toContain('aria-label="Ouvrir la fiche de Alban Testard"');
    expect(html).toContain('Alban Testard');
    expect(html).toContain('Club Fictif A');
    expect(html).toContain('France');
    expect(html).toContain('AAA');
  });

  it('valeurs : mêmes règles de précision qu\'avant la refonte', () => {
    const html = render();
    expect(html).toMatch(/2,5\sM€/);
    expect(html).toMatch(/1\s234/);
    expect(html).toContain('06/2028');
    expect(html).toContain('3,46');      // deux décimales
    expect(html).toContain('7,12');
    expect(html).toContain('>9<');       // entier sans décimale
    expect(html).toContain('84,3');      // pourcentage : une décimale
    expect(html).toContain('P82');       // percentile du pipeline, arrondi à l'affichage
    expect(html).toContain('0,00');      // zéro observé : affiché comme un zéro
  });

  it('donnée absente : tiret nommé, jamais un zéro', () => {
    const sparse = row({ 'Player ID': 'p2', 'Team ID': 't2', Player: 'Basile Essai', Team: 'Club Fictif B', League: 'AAA 2026-27', Position: 'CB' });
    const html = render({ player: sparse });
    // âge, valeur, contrat, minutes et cinq statistiques
    expect(html.match(/donnée absente/g)).toHaveLength(9);
    expect(html.match(/title="Donnée absente"/g)).toHaveLength(9);
    expect(html).not.toMatch(/>0(,0+)?</);
    expect(html).not.toContain('NaN');
    expect(html).not.toMatch(/P\d+/);
    expect(renderToStaticMarkup(<Missing />)).toContain('aria-hidden="true">–');
  });

  it('une valeur marchande nulle n\'est pas affichée comme 0 €', () => {
    const html = render({ player: row({ ...(full as unknown as Record<string, unknown>), 'Market value': 0 }) });
    expect(html).not.toMatch(/>0\s?€/);
    expect(html.match(/donnée absente/g)).toHaveLength(1);
  });

  it('clavier : une seule ligne atteinte par Tab, ses actions la suivent', () => {
    const stop = render({ tabStop: true });
    expect(stop).toMatch(/<tr[^>]*tabindex="0"/);
    expect(stop.match(/<button[^>]*tabindex="0"/g)).toHaveLength(2);
    const other = render({ tabStop: false });
    expect(other).toMatch(/<tr[^>]*tabindex="-1"/);
    expect(other).not.toMatch(/<button[^>]*tabindex="0"/);
    expect(other.match(/<button[^>]*tabindex="-1"/g)).toHaveLength(2);
  });

  it('ligne du dernier joueur consulté et suivi : états nommés, pas seulement colorés', () => {
    const html = render({ selected: true, watched: true });
    expect(html).toContain('aria-current="true"');
    expect(html).toContain('sv-row-selected');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toMatch(/aria-label="Retirer Alban Testard de la liste de suivi"/);
    expect(render()).toMatch(/aria-label="Ajouter Alban Testard à la liste de suivi"/);
  });

  it('colonnes masquées : cellules absentes ; plusieurs saisons : saison affichée', () => {
    const cells = (h: string) => h.match(/<td/g)!.length;
    expect(cells(render())).toBe(cells(render({ showContract: false, showMinutes: false })) + 2);
    expect(render({ showContract: false })).not.toContain('06/2028');
    expect(render({ multiSeason: true })).toContain('>26-27<');
  });

  it('formatFr : nombres au format français', () => {
    expect(formatFr(1234.5, 1)).toMatch(/^1\s234,5$/);
    expect(formatFr(0.129, 2)).toBe('0,13');
  });
});
