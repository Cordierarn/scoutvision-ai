/**
 * Tessera - fichiers de données remis selon l'offre (/data/*), serveur uniquement
 *
 * Les données football sont des fichiers JSON complets produits par le pipeline : un compte qui les reçoit
 * les possède. La restriction d'une offre se fait donc ici, avant l'envoi, jamais dans le navigateur :
 *
 * - liste blanche : seuls les chemins décrits ci-dessous sont remis à un compte client ; tout autre chemin
 *   sous /data est refusé (un nouveau fichier du pipeline reste fermé tant qu'il n'est pas déclaré ici) ;
 * - chaque jeu de données dépend d'une fonction de l'offre, de la saison et de la compétition du chemin ;
 * - les fichiers qui mêlent toutes les compétitions (manifeste, joueurs, équipes, petits temps de jeu) sont
 *   filtrés à la volée pour une offre limitée à certaines compétitions, puis gardés en mémoire ;
 * - un fichier global qui ne peut pas être filtré par compétition (valeurs de marché) est refusé à une offre
 *   limitée.
 * Le propriétaire ne passe pas par ce module : ses fichiers sont servis tels quels. Aucun calcul football
 * n'est modifié : les lignes sont retirées, jamais réécrites.
 */

import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { allows, type Allowance, type CustomerFeatureId, type DataScope, type Entitlements } from './plans';

export type DenyReason = 'feature' | 'season' | 'competition' | 'unknown_dataset';

export interface GeneratedFile {
  body: Buffer;
  gzip: Buffer;
  etag: string;
}

export type DataDecision =
  /** Fichier du pipeline remis tel quel */
  | { kind: 'static' }
  /** Fichier filtré pour l'offre ; null : fichier source absent (404) */
  | { kind: 'generated'; file: () => Promise<GeneratedFile | null> }
  | { kind: 'denied'; reason: DenyReason; feature: CustomerFeatureId | null };

const SEASON = '[0-9]{4}(?:-[0-9]{2})?';
const COMPETITION = '[A-Z][A-Z0-9]{1,7}';

interface DatasetRule {
  pattern: RegExp;
  feature: CustomerFeatureId;
  /** Fichier mêlant toutes les compétitions : filtre à appliquer pour une offre limitée ; 'deny' : non filtrable */
  mixed?: 'columnar' | 'small_samples' | 'deny';
}

/** Jeux de données remis aux comptes clients (chemins relatifs à /data). Tout le reste est refusé. */
export const DATASET_RULES: DatasetRule[] = [
  { pattern: new RegExp(`^/players/(?<season>${SEASON})\\.json$`), feature: 'players.read', mixed: 'columnar' },
  { pattern: new RegExp(`^/teams/(?<season>${SEASON})\\.json$`), feature: 'teams.analyze', mixed: 'columnar' },
  { pattern: new RegExp(`^/small_samples/(?<season>${SEASON})\\.json$`), feature: 'prospects.small_samples', mixed: 'small_samples' },
  { pattern: new RegExp(`^/shots/(?<season>${SEASON})/(?<competition>${COMPETITION})\\.json$`), feature: 'players.shots' },
  { pattern: new RegExp(`^/heatmaps/(?<season>${SEASON})/(?<competition>${COMPETITION})\\.json$`), feature: 'players.heatmaps' },
  { pattern: new RegExp(`^/lineups/(?<season>${SEASON})/(?<competition>${COMPETITION})\\.json$`), feature: 'teams.analyze' },
  { pattern: new RegExp(`^/networks/(?<season>${SEASON})/(?<competition>${COMPETITION})\\.json$`), feature: 'teams.networks' },
  // Courbes d'âge et fiabilité des métriques : agrégats par poste et par métrique, sans ligne de joueur
  { pattern: /^\/models\/(?:age_curves|reliability)\.json$/, feature: 'players.read' },
  { pattern: /^\/models\/transfer\.json$/, feature: 'recruitment.use', mixed: 'deny' },
  { pattern: /^\/market\.json$/, feature: 'market.values', mixed: 'deny' },
];

interface Manifest {
  seasons?: { id: string; players?: number; teams?: number; competitions?: string[] }[];
  competitions?: { key: string; seasons?: string[] }[];
  hasMarketValues?: boolean;
  [key: string]: unknown;
}
interface Columnar { columns: string[]; rows: unknown[][]; [key: string]: unknown }

const lastSeasons = (ids: string[], allowance: Allowance) => (allowance === 'unlimited' ? ids : allowance <= 0 ? [] : ids.slice(-allowance));
const scopeKey = (scope: DataScope) => createHash('sha256')
  .update(`${scope.seasons}|${scope.competitions === 'all' ? '*' : [...scope.competitions].sort().join(',')}`).digest('base64url').slice(0, 12);

/** Lignes d'un fichier colonnes / lignes gardées pour les compétitions permises (colonne « Competition » ou « competition ») */
export function filterColumnar(data: Columnar, competitions: ReadonlySet<string>): Columnar {
  const index = data.columns.findIndex(c => c === 'Competition' || c === 'competition');
  // Sans colonne de compétition, rien ne prouve qu'une ligne est permise : aucune n'est remise
  return { ...data, rows: index < 0 ? [] : data.rows.filter(row => competitions.has(String(row[index]))) };
}

/**
 * Champs d'une ligne joueur qui relèvent d'une fonction à part : le pipeline recopie les valeurs de marché dans
 * chaque fichier joueurs, refuser /data/market.json ne suffit donc pas. Sans la fonction, la valeur est remise
 * à null (colonne conservée : une valeur absente s'affiche « – »).
 * Taille, pied et date de naissance viennent de Transfermarkt (registre des droits, docs/launch/data-rights.json) :
 * retenus comme les valeurs tant que le droit n'est pas confirmé. L'âge reste remis (porte juridique manuelle).
 */
export const FIELD_FEATURES: Readonly<Record<string, CustomerFeatureId>> = {
  'Market value': 'market.values',
  'Contract expires': 'market.values',
  'Estimated value': 'market.values',
  'Height': 'players.bio',
  'Foot': 'players.bio',
  'Birth date': 'players.bio',
};

/** Champs à retenir pour ces droits */
export const withheldFields = (e: Entitlements): string[] => Object.keys(FIELD_FEATURES).filter(field => !allows(e, FIELD_FEATURES[field]));

/** Fichier colonnes / lignes dont les colonnes retenues valent null */
export function withholdColumns(data: Columnar, fields: readonly string[]): Columnar {
  const indexes = fields.map(f => data.columns.indexOf(f)).filter(i => i >= 0);
  if (indexes.length === 0) return data;
  return { ...data, rows: data.rows.map(row => { const copy = row.slice(); for (const i of indexes) copy[i] = null; return copy; }) };
}

export interface DatasetGateOptions {
  dataDir: string;
  /** Nombre de fichiers filtrés gardés en mémoire */
  cacheSize?: number;
}

export function createDatasetGate(options: DatasetGateOptions) {
  const root = path.resolve(options.dataDir);
  const cacheSize = options.cacheSize ?? 16;
  const cache = new Map<string, Promise<GeneratedFile & { rows: number }>>();

  const fileOf = (rel: string) => path.join(root, ...rel.split('/').filter(Boolean));

  /** Fichier transformé, gardé en mémoire tant que la source (taille, date) et le périmètre ne changent pas */
  async function generated(rel: string, key: string, transform: (parsed: unknown) => Promise<{ value: unknown; rows: number }> | { value: unknown; rows: number }) {
    const file = fileOf(rel);
    let info;
    try { info = await stat(file); } catch { return null; }
    if (!info.isFile()) return null;
    const cacheKey = `${rel}|${info.size}|${Math.floor(info.mtimeMs)}|${key}`;
    let pending = cache.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        const out = await transform(JSON.parse(await readFile(file, 'utf8')));
        const body = Buffer.from(JSON.stringify(out.value), 'utf8');
        return { body, gzip: gzipSync(body, { level: 6 }), etag: `W/"e-${createHash('sha256').update(cacheKey).update(body).digest('base64url').slice(0, 22)}"`, rows: out.rows };
      })();
      cache.set(cacheKey, pending);
      // Un échec ne reste pas en cache ; les entrées les plus anciennes sortent
      pending.catch(() => cache.delete(cacheKey));
      while (cache.size > cacheSize) cache.delete(cache.keys().next().value as string);
    }
    return pending;
  }

  async function manifest(): Promise<Manifest | null> {
    try { return JSON.parse(await readFile(fileOf('/index.json'), 'utf8')) as Manifest; } catch { return null; }
  }
  let seasonsCache: { at: number; ids: string[] } | null = null;
  /** Saisons du manifeste, de la plus ancienne à la plus récente (relu au plus toutes les 30 s) */
  async function seasonIds(): Promise<string[]> {
    const now = Date.now();
    if (seasonsCache && now - seasonsCache.at < 30_000) return seasonsCache.ids;
    const ids = ((await manifest())?.seasons ?? []).map(s => s.id).filter(id => typeof id === 'string');
    seasonsCache = { at: now, ids };
    return ids;
  }

  /** Fichier colonnes / lignes réduit au périmètre de l'offre, champs retenus à null */
  const columnarFile = (rel: string, e: Entitlements) => {
    const fields = withheldFields(e);
    return generated(rel, `c:${scopeKey(e.data)}:${fields.join(',')}`, parsed => {
      const scoped = e.data.competitions === 'all' ? parsed as Columnar : filterColumnar(parsed as Columnar, new Set(e.data.competitions));
      const out = withholdColumns(scoped, fields);
      return { value: out, rows: out.rows.length };
    });
  };

  /** Manifeste réduit aux saisons et compétitions de l'offre ; effectifs recomptés sur les fichiers filtrés */
  const manifestFile = (e: Entitlements) => generated('/index.json', `m:${scopeKey(e.data)}:${allows(e, 'market.values') ? 1 : 0}`, async parsed => {
    const full = parsed as Manifest;
    const allowedSeasons = new Set(lastSeasons((full.seasons ?? []).map(s => s.id), e.data.seasons));
    const restricted = e.data.competitions !== 'all';
    const allowedCompetitions = restricted ? new Set(e.data.competitions as readonly string[]) : null;
    const seasons = [];
    for (const season of (full.seasons ?? []).filter(s => allowedSeasons.has(s.id))) {
      if (!allowedCompetitions) { seasons.push(season); continue; }
      const [players, teams] = await Promise.all([columnarFile(`/players/${season.id}.json`, e), columnarFile(`/teams/${season.id}.json`, e)]);
      seasons.push({ ...season, players: players?.rows ?? 0, teams: teams?.rows ?? 0, competitions: (season.competitions ?? []).filter(c => allowedCompetitions.has(c)) });
    }
    const competitions = (full.competitions ?? [])
      .filter(c => !allowedCompetitions || allowedCompetitions.has(c.key))
      .map(c => ({ ...c, seasons: (c.seasons ?? []).filter(s => allowedSeasons.has(s)) }))
      .filter(c => c.seasons.length > 0);
    return { value: { ...full, seasons, competitions, hasMarketValues: !!full.hasMarketValues && allows(e, 'market.values') && !restricted }, rows: seasons.length };
  });

  /**
   * Décision pour un chemin canonique /data/… et les droits d'un compte client. Refus par défaut.
   * Le propriétaire n'appelle pas cette fonction.
   */
  async function decide(e: Entitlements, urlPath: string): Promise<DataDecision> {
    const rel = urlPath.slice('/data'.length);
    const restricted = e.data.competitions !== 'all';
    const limitedSeasons = e.data.seasons !== 'unlimited';
    if (rel === '/index.json') {
      if (!allows(e, 'players.read')) return { kind: 'denied', reason: 'feature', feature: 'players.read' };
      return restricted || limitedSeasons || !allows(e, 'market.values') ? { kind: 'generated', file: () => manifestFile(e) } : { kind: 'static' };
    }
    for (const rule of DATASET_RULES) {
      const match = rule.pattern.exec(rel);
      if (!match) continue;
      if (!allows(e, rule.feature)) return { kind: 'denied', reason: 'feature', feature: rule.feature };
      const { season, competition } = match.groups ?? {};
      if (season && limitedSeasons && !lastSeasons(await seasonIds(), e.data.seasons).includes(season)) return { kind: 'denied', reason: 'season', feature: rule.feature };
      // Fichier mixte servi tel quel seulement si rien n'est à retirer : ni compétition, ni champ retenu
      const fields = rule.mixed === 'columnar' || rule.mixed === 'small_samples' ? withheldFields(e) : [];
      if (!restricted && fields.length === 0) return { kind: 'static' };
      if (competition) return (e.data.competitions as readonly string[]).includes(competition) ? { kind: 'static' } : { kind: 'denied', reason: 'competition', feature: rule.feature };
      if (rule.mixed === 'columnar') return { kind: 'generated', file: () => columnarFile(rel, e) };
      if (rule.mixed === 'small_samples') {
        const allowed = restricted ? new Set(e.data.competitions as readonly string[]) : null;
        return { kind: 'generated', file: () => generated(rel, `s:${scopeKey(e.data)}:${fields.join(',')}`, parsed => {
          const full = parsed as { players?: Record<string, unknown>[] };
          const players = (full.players ?? []).filter(p => !allowed || allowed.has(String(p.Competition)))
            .map(p => (fields.some(f => f in p) ? { ...p, ...Object.fromEntries(fields.filter(f => f in p).map(f => [f, null])) } : p));
          return { value: { ...full, players }, rows: players.length };
        }) };
      }
      // Fichier sans compétition par ligne (valeurs de marché, modèle de transfert) : jamais remis à un périmètre réduit
      if (rule.mixed === 'deny') return restricted ? { kind: 'denied', reason: 'competition', feature: rule.feature } : { kind: 'static' };
      return { kind: 'static' };
    }
    return { kind: 'denied', reason: 'unknown_dataset', feature: null };
  }

  return { decide };
}

export type DatasetGate = ReturnType<typeof createDatasetGate>;
