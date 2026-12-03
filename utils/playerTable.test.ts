/** Moteur de la Base joueurs : recherche, filtres, tri, colonnes (joueurs et clubs fictifs) */
import { describe, expect, it } from 'vitest';
import { PlayerData } from '../types';
import { EMPTY_PROFILE } from './profileFilters';
import {
  COLUMNS_KEY, COLUMNS_VERSION, DEFAULT_COLUMNS, MAX_EXTRA_STATS, PlayerTableQuery,
  columnGroups, conditionRange, filterAndSortPlayers, loadExtraStats, moveActive, nextSort, positionCounts, saveExtraStats, toggleColumn,
} from './playerTable';

const row = (o: Record<string, unknown>) => o as unknown as PlayerData;
const data: PlayerData[] = [
  row({ Player: 'Éric Alpha', Team: 'Club Zéta', Position: 'ST', Age: 24, 'Minutes played': 900, xG: 6.5, Rating: 7.1 }),
  row({ Player: 'Zoé Bravo', Team: 'Club Alpha', Position: 'GK', Age: 31, 'Minutes played': 2700, xG: 0 }),
  row({ Player: 'Emile Charlie', Team: 'Club Delta', Position: 'ST', 'Minutes played': 1800, xG: 2.25, Rating: 6.4 }),
  row({ Player: 'Anne Delta', Team: 'Club Écho', Position: 'CB', Age: 19, 'Minutes played': 450 }),
];
const base: PlayerTableQuery = { search: '', position: 'All', conditions: [], profile: EMPTY_PROFILE, sortField: 'Minutes played', sortOrder: 'desc' };
const names = (q: Partial<PlayerTableQuery>) => filterAndSortPlayers(data, { ...base, ...q }).list.map(p => p.Player);

describe('filterAndSortPlayers', () => {
  it('ne modifie pas les données reçues et trie par minutes décroissantes par défaut', () => {
    const before = data.map(p => p.Player);
    expect(names({})).toEqual(['Zoé Bravo', 'Emile Charlie', 'Éric Alpha', 'Anne Delta']);
    expect(data.map(p => p.Player)).toEqual(before);
  });

  it('recherche sur le nom du joueur ou du club, sans tenir compte de la casse', () => {
    expect(names({ search: 'ALPHA' })).toEqual(['Zoé Bravo', 'Éric Alpha']);
    expect(names({ search: 'introuvable' })).toEqual([]);
  });

  it('poste exact', () => {
    expect(names({ position: 'ST' })).toEqual(['Emile Charlie', 'Éric Alpha']);
  });

  it('condition numérique : une valeur absente ne correspond jamais, un zéro observé reste un zéro', () => {
    expect(names({ conditions: [{ key: 'xG', min: 0, max: '' }] })).toEqual(['Zoé Bravo', 'Emile Charlie', 'Éric Alpha']);
    expect(names({ conditions: [{ key: 'xG', min: '', max: 1 }] })).toEqual(['Zoé Bravo']);
    expect(names({ conditions: [{ key: 'xG', min: 2, max: 7 }, { key: 'Age', min: 20, max: '' }] })).toEqual(['Éric Alpha']);
    expect(names({ conditions: [{ key: 'xG', min: '', max: '' }] })).toHaveLength(4);
  });

  it('tri : valeurs absentes toujours en fin de liste, dans les deux sens', () => {
    expect(names({ sortField: 'Age', sortOrder: 'desc' })).toEqual(['Zoé Bravo', 'Éric Alpha', 'Anne Delta', 'Emile Charlie']);
    expect(names({ sortField: 'Age', sortOrder: 'asc' })).toEqual(['Anne Delta', 'Éric Alpha', 'Zoé Bravo', 'Emile Charlie']);
    expect(names({ sortField: 'Rating', sortOrder: 'asc' }).slice(0, 2)).toEqual(['Emile Charlie', 'Éric Alpha']);
  });

  it('tri du texte selon l\'ordre alphabétique français (les accents ne renvoient pas en fin de liste)', () => {
    expect(names({ sortField: 'Player', sortOrder: 'asc' })).toEqual(['Anne Delta', 'Emile Charlie', 'Éric Alpha', 'Zoé Bravo']);
    expect(names({ sortField: 'Team', sortOrder: 'desc' })).toEqual(['Éric Alpha', 'Anne Delta', 'Emile Charlie', 'Zoé Bravo']);
  });

  it('filtres de profil : joueurs écartés faute de donnée comptés par champ', () => {
    const { list, missing } = filterAndSortPlayers(data, { ...base, profile: { ...EMPTY_PROFILE, feet: ['Left'] } });
    expect(list).toEqual([]);
    expect(missing.foot).toBe(4);
  });
});

describe('nextSort', () => {
  it('même colonne : le sens s\'inverse', () => {
    expect(nextSort({ field: 'xG', order: 'desc' }, 'xG')).toEqual({ field: 'xG', order: 'asc' });
    expect(nextSort({ field: 'xG', order: 'asc' }, 'xG')).toEqual({ field: 'xG', order: 'desc' });
  });
  it('autre colonne : A → Z pour le texte, du plus grand au plus petit pour les nombres', () => {
    for (const f of ['Player', 'Team', 'Position']) expect(nextSort({ field: 'xG', order: 'asc' }, f)).toEqual({ field: f, order: 'asc' });
    for (const f of ['Age', 'Market value', 'Rating']) expect(nextSort({ field: 'Player', order: 'asc' }, f)).toEqual({ field: f, order: 'desc' });
  });
});

describe('positionCounts, conditionRange', () => {
  it('effectif par poste', () => {
    expect(Object.fromEntries(positionCounts(data))).toEqual({ ST: 2, GK: 1, CB: 1 });
  });
  it('bornes en clair, virgule décimale', () => {
    expect(conditionRange({ min: 5, max: '' })).toBe('≥ 5');
    expect(conditionRange({ min: '', max: '0.5' })).toBe('≤ 0,5');
    expect(conditionRange({ min: 1.5, max: 8 })).toBe('1,5 – 8');
    expect(conditionRange({ min: 0, max: '' })).toBe('≥ 0');
    expect(conditionRange({ min: '', max: '' })).toBe('sans borne');
  });
});

const memoryStorage = (initial: Record<string, string> = {}) => {
  const store = new Map(Object.entries(initial));
  return { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); }, store };
};

describe('préférence de colonnes (clé, version et forme inchangées)', () => {
  it('clé et forme enregistrées avant la refonte, relues telles quelles', () => {
    expect(COLUMNS_KEY).toBe('scoutvision_db_columns');
    expect(COLUMNS_VERSION).toBe(2);
    const saved = memoryStorage({ scoutvision_db_columns: '{"version":2,"columns":["Rating","Goals","Contract expires"]}' });
    expect(loadExtraStats(saved)).toEqual(['Rating', 'Goals', 'Contract expires']);
  });

  it('écriture : même forme, relue à l\'identique', () => {
    const s = memoryStorage();
    saveExtraStats(['Goals', 'Minutes played'], s);
    expect(s.store.get('scoutvision_db_columns')).toBe('{"version":2,"columns":["Goals","Minutes played"]}');
    expect(loadExtraStats(s)).toEqual(['Goals', 'Minutes played']);
  });

  it('préférence absente, illisible ou d\'une autre version : colonnes par défaut, rien n\'est effacé', () => {
    expect(loadExtraStats(memoryStorage())).toEqual(DEFAULT_COLUMNS);
    expect(loadExtraStats(null)).toEqual(DEFAULT_COLUMNS);
    const broken = memoryStorage({ scoutvision_db_columns: '{oups' });
    expect(loadExtraStats(broken)).toEqual(DEFAULT_COLUMNS);
    expect(broken.store.get('scoutvision_db_columns')).toBe('{oups');
    expect(loadExtraStats(memoryStorage({ scoutvision_db_columns: '{"version":1,"columns":["Goals"]}' }))).toEqual(DEFAULT_COLUMNS);
  });

  it('colonnes verrouillées, doublons et dépassement écartés à la lecture ; une liste vide reste vide', () => {
    const many = Array.from({ length: 12 }, (_, i) => `M${i}`);
    expect(loadExtraStats(memoryStorage({ scoutvision_db_columns: JSON.stringify({ version: 2, columns: ['xG', 'Goals', 'Goals', 7, ...many] }) }))).toEqual(['Goals', ...many.slice(0, MAX_EXTRA_STATS - 1)]);
    expect(loadExtraStats(memoryStorage({ scoutvision_db_columns: '{"version":2,"columns":[]}' }))).toEqual([]);
  });

  it('stockage qui refuse l\'écriture : non bloquant', () => {
    const failing = { getItem: () => null, setItem: () => { throw new Error('plein'); }, removeItem: () => {} };
    expect(() => saveExtraStats(['Goals'], failing)).not.toThrow();
  });
});

describe('toggleColumn', () => {
  it('ajoute en fin de liste, retire sans changer l\'ordre', () => {
    expect(toggleColumn(['Rating'], 'Goals')).toEqual(['Rating', 'Goals']);
    expect(toggleColumn(['Rating', 'Goals', 'Assists'], 'Goals')).toEqual(['Rating', 'Assists']);
  });
  it('colonne verrouillée ou maximum atteint : liste inchangée', () => {
    expect(toggleColumn(['Rating'], 'xG')).toEqual(['Rating']);
    expect(toggleColumn(['A', 'B'], 'C', 2)).toEqual(['A', 'B']);
    expect(toggleColumn(['A', 'B'], 'B', 2)).toEqual(['A']);
  });
});

describe('columnGroups', () => {
  const label = (k: string) => ({ Goals: 'Buts', 'Contract expires': 'Fin de contrat', 'Minutes played': 'Minutes jouées' }[k] ?? k);
  const keys = ['Minutes played', 'Goals', 'xG', 'xA', 'Rating', 'Mesure inconnue'];
  const flat = (search: string) => columnGroups(keys, search, label).flatMap(g => g.options.map(o => o.key));

  it('contexte en tête, aucune colonne perdue ni répétée, xG et xA verrouillées', () => {
    const groups = columnGroups(keys, '', label);
    expect(groups[0]).toMatchObject({ id: 'context', label: 'Contexte' });
    expect(groups[0].options.map(o => o.key)).toEqual(['Minutes played', 'Contract expires']);
    expect(flat('').slice().sort()).toEqual([...keys, 'Contract expires'].sort());
    const locked = groups.flatMap(g => g.options).filter(o => o.locked).map(o => o.key).sort();
    expect(locked).toEqual(['xA', 'xG']);
  });

  it('recherche sur le libellé français ou le nom de la donnée, groupes vides retirés', () => {
    expect(flat('buts')).toEqual(['Goals']);
    expect(flat('GOAL')).toEqual(['Goals']);
    expect(flat('contrat')).toEqual(['Contract expires']);
    expect(columnGroups(keys, 'zzz', label)).toEqual([]);
  });
});

describe('moveActive', () => {
  const keys = ['a', 'b', 'c'];
  it('flèches : première ou dernière option sans option active, puis voisine, sans boucler', () => {
    expect(moveActive(keys, null, 1)).toBe('a');
    expect(moveActive(keys, null, -1)).toBe('c');
    expect(moveActive(keys, 'a', 1)).toBe('b');
    expect(moveActive(keys, 'c', 1)).toBe('c');
    expect(moveActive(keys, 'a', -1)).toBe('a');
    expect(moveActive(keys, 'b', 10)).toBe('c');
    expect(moveActive(keys, 'disparue', 1)).toBe('a');
    expect(moveActive([], 'a', 1)).toBeNull();
  });
});
