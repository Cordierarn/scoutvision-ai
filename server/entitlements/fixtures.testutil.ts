/**
 * Dossier de données fictif pour les tests des offres : trois saisons, quatre compétitions, noms inventés.
 * Même forme que les fichiers du pipeline (colonnes / lignes, un fichier par saison et par compétition).
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const SEASONS = ['2023-24', '2024-25', '2025-26'];
export const LATEST = '2025-26';
export const COMPETITIONS = ['ENG', 'ESP', 'POR', 'UCL'];
/** Compétitions de l'offre Free présentes dans le jeu fictif */
export const FREE_IN_FIXTURE = ['ENG', 'ESP'];

const write = (file: string, value: unknown) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(value)); };

export function playersOf(season: string) {
  return {
    // Comme le pipeline : les valeurs de marché sont recopiées dans chaque fichier joueurs ; âge, date de naissance,
    // taille, pied, photo et logo figurent sur chaque ligne (valeurs fictives)
    columns: ['Player ID', 'Player', 'Team', 'Competition', 'Season', 'Minutes played', 'Market value', 'Contract expires', 'Estimated value',
      'Age', 'Birth date', 'Height', 'Foot', 'Image', 'Team logo'],
    rows: COMPETITIONS.flatMap(c => [1, 2, 3].map(n => [`p_${c}_${n}`, `Joueur Fictif ${c} ${n}`, `Club Fictif ${c}`, c, season, 900 + n, 1000 * n, '2099-06-30', 1100 * n,
      20 + n, `200${n}-01-01`, 180 + n, 'right', `https://cdn.pitchapi.dev/images/players/p${n}.webp`, `https://cdn.pitchapi.dev/images/teams/t${n}.webp`])),
  };
}
export function teamsOf(season: string) {
  return { columns: ['team_id', 'team', 'competition', 'season'], rows: COMPETITIONS.map(c => [`t_${c}`, `Club Fictif ${c}`, c, season]) };
}

export function createFixtureData(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'tessera-offres-'));
  write(path.join(root, 'index.json'), {
    generatedAt: '2026-01-01T00:00:00+00:00', source: 'fixture', hasMarketValues: true,
    seasons: SEASONS.map(id => ({ id, players: 12, teams: 4, competitions: COMPETITIONS })),
    competitions: COMPETITIONS.map((key, i) => ({ key, name: `Compétition fictive ${key}`, tier: i < 2 ? 1 : 2, seasons: SEASONS })),
    models: { valuation: { players: 12 } },
  });
  for (const season of SEASONS) {
    write(path.join(root, 'players', `${season}.json`), playersOf(season));
    write(path.join(root, 'teams', `${season}.json`), teamsOf(season));
    write(path.join(root, 'small_samples', `${season}.json`), {
      season, labels: ['Shots per 90'], fields: ['value'], minMatches: 4, minMinutes: 180,
      players: COMPETITIONS.map(c => ({ 'Player ID': `p_${c}_petit`, Player: `Remplaçant Fictif ${c}`, Competition: c, 'Minutes played': 200, 'Market value': 500 })),
    });
    for (const competition of COMPETITIONS) {
      for (const kind of ['shots', 'heatmaps', 'lineups', 'networks']) write(path.join(root, kind, season, `${competition}.json`), { kind, season, competition, marque: `${kind}-${competition}-${season}` });
    }
  }
  write(path.join(root, 'models', 'age_curves.json'), { pairs: 1, curves: {} });
  write(path.join(root, 'models', 'reliability.json'), { method: 'fixture', metrics: {} });
  write(path.join(root, 'models', 'transfer.json'), { movers: ['Joueur Fictif POR 1'], validation: {} });
  write(path.join(root, 'market.json'), { scrapedAt: null, columns: ['Player ID', 'Market value'], rows: COMPETITIONS.map(c => [`p_${c}_1`, 1000]) });
  write(path.join(root, 'forecast.json'), { matches: [{ id: 'match-fictif' }] });
  write(path.join(root, 'forecast', 'market_benchmark.json'), { reference: 'fictive' });
  write(path.join(root, 'lab', 'experiments.json'), { experiments: ['fictive'] });
  // Indice de valeur sportive (TPVI) : sous lab/, donc réservé au propriétaire
  write(path.join(root, 'lab', 'tpvi', 'index.json'), { model: 'tpvi-fictif', seasons: [{ id: LATEST, file: `${LATEST}.json` }] });
  write(path.join(root, 'lab', 'tpvi', `${LATEST}.json`), { players: { columns: ['player_id', 'index'], rows: [['joueur-fictif', 61.5]] } });
  write(path.join(root, 'lab', 'tpvi', 'validation.json'), { model: 'tpvi-fictif' });
  write(path.join(root, 'lab', 'tpvi-hybrid', 'research.json'), { model: 'tpvi-hybride-fictif', status: 'research' });
  // Fichier que le pipeline pourrait ajouter un jour : fermé aux clients tant qu'il n'est pas déclaré
  write(path.join(root, 'nouveau', 'jeu.json'), { secret: 'non déclaré' });
  return root;
}
