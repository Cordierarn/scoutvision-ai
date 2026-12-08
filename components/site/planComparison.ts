/**
 * Tessera - comparatif public des offres, tiré du catalogue appliqué par le serveur
 *
 * Aucune promesse n'est écrite à la main : chaque ligne vient de `PLANS`, `CUSTOMER_FEATURES` et des fonctions
 * retenues faute de droit de données confirmé (`pendingFeatures`, mêmes règles que le garde). Si le catalogue
 * change, le comparatif change ; un test échoue si une fonction du catalogue n'a pas de place ici.
 *
 * Aucun prix : il n'existe pas dans le dépôt (la facturation lit le prix chez Stripe, en mode essai seulement).
 * Les fonctions du propriétaire (`owner.*`) ne sont pas des fonctions d'offre et n'apparaissent jamais.
 */
import { CUSTOMER_FEATURES, PLANS, QUOTA_LABELS, type Allowance, type CustomerFeatureId, type DataScope, type PlanId } from '../../server/entitlements/plans';

export type Cell =
  | { kind: 'yes' }
  | { kind: 'no' }
  | { kind: 'text'; text: string }
  /** Fonction retenue pour toutes les offres tant que le droit de données n'est pas confirmé */
  | { kind: 'withheld' };

export interface ComparisonRow { id: string; label: string; detail?: string; cells: Record<PlanId, Cell> }
export interface ComparisonGroup { id: string; title: string; rows: ComparisonRow[] }

export const PUBLIC_PLANS: readonly PlanId[] = ['free', 'pro'];

/** Codes de compétition du catalogue → nom public (pays du championnat) */
export const COMPETITION_NAMES: Record<string, string> = {
  ENG: 'Angleterre', ESP: 'Espagne', FRA: 'France', GER: 'Allemagne', ITA: 'Italie',
};

/** Groupes du comparatif : chaque fonction client y figure une fois et une seule (vérifié par les tests) */
export const FEATURE_GROUPS: readonly { id: string; title: string; features: readonly CustomerFeatureId[] }[] = [
  { id: 'analysis', title: 'Analyse', features: ['players.read', 'players.bio', 'players.shots', 'players.heatmaps', 'prospects.small_samples', 'teams.analyze', 'teams.networks'] },
  { id: 'tools', title: 'Outils de scouting', features: ['comparison.use', 'similarity.use', 'prospects.use', 'watchlist.use', 'reports.dossier'] },
  { id: 'exports', title: 'Exports', features: ['export.csv', 'export.pdf'] },
  { id: 'ai', title: 'Rédaction par l\'IA', features: ['ai.scout_report', 'ai.compare', 'ai.hunter', 'ai.opposition'] },
  { id: 'market', title: 'Marché et recrutement', features: ['recruitment.use', 'market.values'] },
];

const fr = (n: number) => n.toLocaleString('fr-FR');

export function seasonsText(seasons: Allowance): string {
  if (seasons === 'unlimited') return 'Toutes les saisons de la base';
  if (seasons <= 0) return 'Aucune';
  return seasons === 1 ? 'Saison la plus récente' : `${fr(seasons)} saisons les plus récentes`;
}

export function competitionsText(competitions: DataScope['competitions']): string {
  if (competitions === 'all') return 'Toutes les compétitions de la base';
  const names = competitions.map(code => COMPETITION_NAMES[code]);
  if (names.some(n => !n)) throw new Error(`Compétition sans nom public : ${competitions.join(', ')}`);
  return `${fr(names.length)} championnats : ${names.join(', ')}`;
}

export function quotaText(day: Allowance, month: Allowance): Cell {
  if (day === 0 || month === 0) return { kind: 'no' };
  const part = (a: Allowance, unit: string) => (a === 'unlimited' ? `sans limite par ${unit}` : `${fr(a)} par ${unit}`);
  return { kind: 'text', text: `${part(day, 'jour')}, ${part(month, 'mois')}` };
}

/**
 * Comparatif des offres publiques. `withheld` : fonctions que le serveur retient pour tout compte client
 * (`pendingFeatures(droits confirmés)`), affichées « pas encore ouvert » dans toutes les offres.
 */
export function planComparison(withheld: readonly CustomerFeatureId[]): ComparisonGroup[] {
  const held = new Set(withheld);
  const data: ComparisonGroup = {
    id: 'data', title: 'Données',
    rows: [
      { id: 'data.seasons', label: 'Saisons', cells: cellsOf(id => ({ kind: 'text', text: seasonsText(PLANS[id].data.seasons) })) },
      { id: 'data.competitions', label: 'Compétitions', cells: cellsOf(id => ({ kind: 'text', text: competitionsText(PLANS[id].data.competitions) })) },
    ],
  };
  const features: ComparisonGroup[] = FEATURE_GROUPS.map(g => ({
    id: g.id, title: g.title,
    rows: g.features.map((f): ComparisonRow => ({
      id: f, label: CUSTOMER_FEATURES[f].label,
      cells: cellsOf(id => (held.has(f) ? { kind: 'withheld' } as const : PLANS[id].features[f] ? { kind: 'yes' } as const : { kind: 'no' } as const)),
    })),
  }));
  const ai = features.find(g => g.id === 'ai')!;
  ai.rows.push({
    id: 'quota.ai.requests', label: QUOTA_LABELS['ai.requests'], detail: 'Demandes de rédaction, toutes fonctions IA confondues',
    cells: cellsOf(id => quotaText(PLANS[id].quotas['ai.requests'].day, PLANS[id].quotas['ai.requests'].month)),
  });
  return [data, ...features];
}

function cellsOf(make: (id: PlanId) => Cell): Record<PlanId, Cell> {
  return Object.fromEntries(PUBLIC_PLANS.map(id => [id, make(id)])) as Record<PlanId, Cell>;
}

export const cellText = (c: Cell): string =>
  c.kind === 'yes' ? 'Inclus' : c.kind === 'no' ? 'Non inclus' : c.kind === 'withheld' ? 'Pas encore ouvert' : c.text;

/** Résumé d'une offre pour les cartes : ce qu'elle ajoute, en phrases tirées du catalogue */
export function planHighlights(plan: PlanId, withheld: readonly CustomerFeatureId[]): string[] {
  const p = PLANS[plan];
  const held = new Set(withheld);
  const out = [`${seasonsText(p.data.seasons)} ; ${competitionsText(p.data.competitions).replace(/^./, c => c.toLowerCase())}`];
  const open = (f: CustomerFeatureId) => p.features[f] && !held.has(f);
  const tools = FEATURE_GROUPS.find(g => g.id === 'tools')!.features.filter(open).map(f => CUSTOMER_FEATURES[f].label);
  if (tools.length) out.push(tools.join(', '));
  const exports = FEATURE_GROUPS.find(g => g.id === 'exports')!.features.filter(open).map(f => CUSTOMER_FEATURES[f].label);
  out.push(exports.length ? exports.join(' et ') : 'Sans export');
  const q = quotaText(p.quotas['ai.requests'].day, p.quotas['ai.requests'].month);
  out.push(q.kind === 'text' ? `Analyses IA : ${q.text}` : 'Sans analyse IA');
  return out;
}
