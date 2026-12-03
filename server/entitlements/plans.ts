/**
 * Tessera - offres et droits (catalogue versionné, sans effet de bord)
 *
 *   Offre → Fonctions (booléens) → Périmètre de données → Quotas d'usage.
 *
 * Source unique de ce qu'une offre permet : le garde (server/privateServer.ts) et l'API de session lisent ce
 * catalogue, le navigateur ne reçoit que le résultat (`publicSummary`) et n'envoie jamais de nom d'offre.
 * - Le propriétaire n'a pas d'offre : il reçoit `OWNER_ENTITLEMENTS`, sans lecture en base, sans quota,
 *   indépendamment de toute facturation.
 * - Les fonctions `owner.*` (Pronostics, Labo paris, Laboratoire) ne figurent dans aucune offre : le type
 *   `PlanDefinition` ne les accepte pas et `resolveEntitlements` les force à faux pour tout compte client.
 * - Aucun prix ici : une offre est un identifiant, un libellé et des droits.
 * - Toute modification d'une règle incrémente `ENTITLEMENTS_VERSION` et met à jour docs/entitlements.md.
 *
 * Portée réelle de chaque fonction (`enforcement`) :
 *   dataset  : le serveur refuse ou filtre les fichiers /data correspondants (server/entitlements/datasets.ts) ;
 *   endpoint : le serveur refuse l'appel d'API ;
 *   client   : la fonction tourne dans le navigateur sur des données déjà remises ; le masquage est un confort,
 *              pas une protection. Ce que le compte ne doit pas voir n'est jamais remis (périmètre de données).
 */

export const ENTITLEMENTS_VERSION = 1;

export type Enforcement = 'dataset' | 'endpoint' | 'client';

export interface FeatureDefinition {
  /** Libellé affiché (français) */
  label: string;
  enforcement: Enforcement;
}

/** Fonctions qu'une offre client peut accorder */
export const CUSTOMER_FEATURES = {
  'players.read': { label: 'Base joueurs et fiches', enforcement: 'dataset' },
  'players.shots': { label: 'Cartes de tirs', enforcement: 'dataset' },
  'players.heatmaps': { label: 'Cartes de chaleur', enforcement: 'dataset' },
  'prospects.small_samples': { label: 'Petits temps de jeu', enforcement: 'dataset' },
  'teams.analyze': { label: 'Analyse d\'équipe', enforcement: 'dataset' },
  'teams.networks': { label: 'Réseaux de passes', enforcement: 'dataset' },
  'recruitment.use': { label: 'Recrutement', enforcement: 'dataset' },
  'market.values': { label: 'Valeurs de marché et contrats', enforcement: 'dataset' },
  'comparison.use': { label: 'Comparaison', enforcement: 'client' },
  'similarity.use': { label: 'Joueurs similaires', enforcement: 'client' },
  'prospects.use': { label: 'Chasseur de pépites', enforcement: 'client' },
  'watchlist.use': { label: 'Liste de suivi', enforcement: 'client' },
  'reports.dossier': { label: 'Rapports de scouting', enforcement: 'client' },
  'export.csv': { label: 'Export CSV', enforcement: 'client' },
  'export.pdf': { label: 'Export PDF', enforcement: 'client' },
  'ai.scout_report': { label: 'Rapport IA', enforcement: 'endpoint' },
  'ai.compare': { label: 'Comparaison commentée par l\'IA', enforcement: 'endpoint' },
  'ai.hunter': { label: 'Assistant du Chasseur', enforcement: 'endpoint' },
  'ai.opposition': { label: 'Analyse d\'adversaire par l\'IA', enforcement: 'endpoint' },
} as const satisfies Record<string, FeatureDefinition>;

/** Fonctions du propriétaire : jamais dans une offre */
export const OWNER_FEATURES = {
  'owner.forecast': { label: 'Pronostics', enforcement: 'endpoint' },
  'owner.betting': { label: 'Labo paris', enforcement: 'endpoint' },
  'owner.laboratory': { label: 'Laboratoire', enforcement: 'endpoint' },
} as const satisfies Record<string, FeatureDefinition>;

export type CustomerFeatureId = keyof typeof CUSTOMER_FEATURES;
export type OwnerFeatureId = keyof typeof OWNER_FEATURES;
export type FeatureId = CustomerFeatureId | OwnerFeatureId;

export const CUSTOMER_FEATURE_IDS = Object.keys(CUSTOMER_FEATURES) as CustomerFeatureId[];
export const OWNER_FEATURE_IDS = Object.keys(OWNER_FEATURES) as OwnerFeatureId[];
export const FEATURES: Record<FeatureId, FeatureDefinition> = { ...CUSTOMER_FEATURES, ...OWNER_FEATURES };

/** Quantité permise : un nombre (0 : rien) ou sans limite */
export type Allowance = number | 'unlimited';

/** Quotas d'usage (compteurs persistants) : fenêtres jour et mois, heure de Paris */
export type QuotaId = 'ai.requests';
export const QUOTA_IDS: QuotaId[] = ['ai.requests'];
export const QUOTA_LABELS: Record<QuotaId, string> = { 'ai.requests': 'Analyses IA' };
export interface QuotaAllowance { day: Allowance; month: Allowance }

export interface DataScope {
  /** Nombre de saisons les plus récentes remises */
  seasons: Allowance;
  /** Compétitions remises (clés du manifeste) */
  competitions: 'all' | readonly string[];
}

export type PlanId = 'free' | 'pro';
/** Offre effective d'un compte : une offre client, ou le propriétaire (hors offres) */
export type EffectivePlan = PlanId | 'owner';

export interface PlanDefinition {
  id: PlanId;
  label: string;
  /** Ordre des offres (montée en gamme possible vers un rang supérieur) */
  rank: number;
  features: Record<CustomerFeatureId, boolean>;
  data: DataScope;
  quotas: Record<QuotaId, QuotaAllowance>;
}

const all = (value: boolean) => Object.fromEntries(CUSTOMER_FEATURE_IDS.map(id => [id, value])) as Record<CustomerFeatureId, boolean>;

/** Cinq grands championnats (offre Free) */
export const FREE_COMPETITIONS = ['ENG', 'ESP', 'FRA', 'GER', 'ITA'] as const;

export const PLANS: Record<PlanId, PlanDefinition> = {
  free: {
    id: 'free',
    label: 'Free',
    rank: 0,
    features: {
      ...all(true),
      'recruitment.use': false,
      'market.values': false,
      'export.csv': false,
      'export.pdf': false,
      'ai.scout_report': false,
      'ai.compare': false,
      'ai.hunter': false,
      'ai.opposition': false,
    },
    data: { seasons: 1, competitions: FREE_COMPETITIONS },
    quotas: { 'ai.requests': { day: 0, month: 0 } },
  },
  pro: {
    id: 'pro',
    label: 'Pro',
    rank: 1,
    features: all(true),
    data: { seasons: 'unlimited', competitions: 'all' },
    quotas: { 'ai.requests': { day: 20, month: 200 } },
  },
};

/** Offre d'un compte actif sans attribution valide (absente, inconnue ou expirée) */
export const DEFAULT_PLAN: PlanId = 'free';

/**
 * Plafond quotidien des appels IA de l'ensemble des comptes clients (protection du coût) ; le propriétaire
 * n'y est pas soumis. Réglable par TESSERA_AI_GLOBAL_DAILY_CAP (0 : IA coupée pour les clients).
 */
export const DEFAULT_GLOBAL_AI_DAILY_CAP = 500;

export const isPlanId = (value: unknown): value is PlanId => typeof value === 'string' && Object.prototype.hasOwnProperty.call(PLANS, value);

/** Appel d'API → fonction qui l'autorise (appels IA comptés dans le quota `ai.requests`) */
export const AI_ENDPOINT_FEATURES: Record<string, CustomerFeatureId> = {
  '/api/scout-report': 'ai.scout_report',
  '/api/ai/compare': 'ai.compare',
  '/api/ai/hunter': 'ai.hunter',
  '/api/ai/opposition': 'ai.opposition',
};

// ============================================
// RÉSOLUTION
// ============================================

/** Attribution d'offre lue en base (tessera.plan_assignments) */
export interface PlanAssignment {
  plan: string;
  /** Fin de validité (ms) ; null : sans échéance */
  validUntil: number | null;
}

export interface Entitlements {
  version: number;
  plan: EffectivePlan;
  label: string;
  owner: boolean;
  features: Record<FeatureId, boolean>;
  data: DataScope;
  quotas: Record<QuotaId, QuotaAllowance>;
  /** Pourquoi cette offre : attribution valide, ou repli sur l'offre par défaut */
  source: 'owner' | 'assignment' | 'default' | 'expired' | 'unknown_plan';
}

const UNLIMITED: QuotaAllowance = { day: 'unlimited', month: 'unlimited' };

export const OWNER_ENTITLEMENTS: Entitlements = Object.freeze({
  version: ENTITLEMENTS_VERSION,
  plan: 'owner',
  label: 'Propriétaire',
  owner: true,
  features: Object.fromEntries([...CUSTOMER_FEATURE_IDS, ...OWNER_FEATURE_IDS].map(id => [id, true])) as Record<FeatureId, boolean>,
  data: { seasons: 'unlimited', competitions: 'all' },
  quotas: { 'ai.requests': UNLIMITED },
  source: 'owner',
} satisfies Entitlements);

const ownerFeaturesDenied = Object.fromEntries(OWNER_FEATURE_IDS.map(id => [id, false])) as Record<OwnerFeatureId, boolean>;

function fromPlan(plan: PlanDefinition, source: Entitlements['source']): Entitlements {
  return {
    version: ENTITLEMENTS_VERSION, plan: plan.id, label: plan.label, owner: false,
    // Fonctions du propriétaire écrites en dernier : aucune offre ne peut les accorder
    features: { ...plan.features, ...ownerFeaturesDenied },
    data: plan.data, quotas: plan.quotas, source,
  };
}

/**
 * Droits effectifs d'un compte. Le rôle de propriétaire (table tessera.owners, lu par l'authentification)
 * l'emporte sur toute attribution ; sinon l'attribution valide, sinon l'offre par défaut.
 */
export function resolveEntitlements(input: { owner: boolean; assignment: PlanAssignment | null; now: number }): Entitlements {
  if (input.owner) return OWNER_ENTITLEMENTS;
  const a = input.assignment;
  if (!a) return fromPlan(PLANS[DEFAULT_PLAN], 'default');
  if (!isPlanId(a.plan)) return fromPlan(PLANS[DEFAULT_PLAN], 'unknown_plan');
  if (a.validUntil !== null && a.validUntil <= input.now) return fromPlan(PLANS[DEFAULT_PLAN], 'expired');
  return fromPlan(PLANS[a.plan], 'assignment');
}

export const allows = (e: Entitlements, feature: FeatureId): boolean => e.features[feature] === true;

/** Offre supérieure proposée à ce compte (aucune pour le propriétaire et pour l'offre la plus haute) */
export function upgradeTarget(e: Entitlements): PlanId | null {
  if (e.owner) return null;
  const current = PLANS[e.plan as PlanId];
  const next = Object.values(PLANS).filter(p => p.rank > current.rank).sort((a, b) => a.rank - b.rank)[0];
  return next ? next.id : null;
}

// ============================================
// RÉSUMÉ REMIS AU NAVIGATEUR
// ============================================

export interface QuotaStatus {
  id: QuotaId;
  label: string;
  period: 'day' | 'month';
  /** null : sans limite */
  limit: number | null;
  used: number;
  /** null : sans limite */
  remaining: number | null;
  /** Remise à zéro (ISO 8601) */
  resetsAt: string;
}

export interface PublicEntitlements {
  version: number;
  plan: EffectivePlan;
  label: string;
  features: Record<string, boolean>;
  data: { seasons: number | null; competitions: string[] | null };
  /** null : compteurs momentanément illisibles */
  quotas: QuotaStatus[] | null;
  upgrade: { eligible: boolean; plan: PlanId | null; label: string | null };
}

/** Ce que le navigateur peut savoir : offre, fonctions, périmètre, quotas, montée en gamme. Rien d'interne. */
export function publicSummary(e: Entitlements, quotas: QuotaStatus[] | null): PublicEntitlements {
  const target = upgradeTarget(e);
  // Les fonctions du propriétaire ne sont nommées qu'au propriétaire
  const ids: FeatureId[] = e.owner ? [...CUSTOMER_FEATURE_IDS, ...OWNER_FEATURE_IDS] : CUSTOMER_FEATURE_IDS;
  return {
    version: e.version, plan: e.plan, label: e.label,
    features: Object.fromEntries(ids.map(id => [id, allows(e, id)])),
    data: {
      seasons: e.data.seasons === 'unlimited' ? null : e.data.seasons,
      competitions: e.data.competitions === 'all' ? null : [...e.data.competitions],
    },
    quotas,
    upgrade: { eligible: target !== null, plan: target, label: target ? PLANS[target].label : null },
  };
}
