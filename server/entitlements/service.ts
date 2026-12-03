/**
 * Tessera - droits d'un compte pour une requête (serveur uniquement)
 *
 * Relie le catalogue (plans.ts), l'attribution lue en base et les compteurs d'usage (usage.ts) et les fichiers
 * de données (datasets.ts). Le garde (server/privateServer.ts) n'appelle que ce service :
 *
 * - `resolve` : droits effectifs. Propriétaire : aucune lecture en base, aucun quota, aucune dépendance à une
 *   offre ou à la facturation. Compte client : attribution lue en base (gardée 30 s), offre par défaut si elle
 *   manque, est inconnue ou a expiré. Base illisible : l'erreur remonte et le garde refuse (jamais d'accès par défaut).
 * - `reserveAi` : réserve un appel IA avant de joindre le fournisseur, sur le jour et le mois du compte et sur
 *   le plafond quotidien de l'ensemble des clients ; `settle(false)` rend l'appel s'il n'a pas abouti.
 * - `summary` : ce que le navigateur peut savoir (offre, fonctions, quotas restants).
 * - `invalidate` : oublie l'attribution gardée d'un compte (après une synchronisation de la facturation).
 * Ce service ne joint jamais un prestataire de paiement : la facturation (server/billing) ne fait que compléter
 * l'attribution lue par le magasin d'usage, à partir de l'état synchronisé des abonnements.
 */

import { createDatasetGate, type DatasetGate } from './datasets';
import {
  DEFAULT_GLOBAL_AI_DAILY_CAP, QUOTA_LABELS, type DataRight, type Entitlements, type PlanAssignment, type PublicEntitlements, type QuotaStatus,
  publicSummary, resolveEntitlements,
} from './plans';
import { finite, periodsAt, type ReserveInput, type UsageStore } from './usage';

export type EntitlementsMode = 'off' | 'enforce';

export interface EntitlementSubject {
  /** uuid Supabase Auth du compte, tiré de la session vérifiée */
  userId: string;
  /** Propriétaire d'après tessera.owners (lu par l'authentification) */
  owner: boolean;
}

export type AiReservation =
  | { ok: true; settle(succeeded: boolean): Promise<void> }
  | { ok: false; code: 'quota_exhausted' | 'global_limit'; message: string; period: 'day' | 'month'; resetsAt: number };

export interface EntitlementServiceOptions {
  store: UsageStore;
  dataDir: string;
  /** Plafond quotidien des appels IA de tous les comptes clients */
  globalAiDailyCap?: number;
  /** Droits de données confirmés (TESSERA_DATA_RIGHTS) ; absent : aucun, les fonctions concernées restent retenues */
  dataRights?: readonly DataRight[];
  /** Durée de garde d'une attribution (ms) ; 30 s par défaut */
  cacheMs?: number;
  now?: () => number;
  log?: (message: string) => void;
}

export function createEntitlementService(opts: EntitlementServiceOptions) {
  const now = opts.now ?? (() => Date.now());
  const log = opts.log ?? (m => console.warn(m));
  const cacheMs = opts.cacheMs ?? 30_000;
  const globalCap = opts.globalAiDailyCap ?? DEFAULT_GLOBAL_AI_DAILY_CAP;
  const assignments = new Map<string, { at: number; value: PlanAssignment | null }>();
  const datasets: DatasetGate = createDatasetGate({ dataDir: opts.dataDir });

  async function resolve(subject: EntitlementSubject): Promise<Entitlements> {
    const t = now();
    if (subject.owner) return resolveEntitlements({ owner: true, assignment: null, now: t });
    const rights = opts.dataRights ?? [];
    const cached = assignments.get(subject.userId);
    let assignment: PlanAssignment | null;
    if (cached && t - cached.at < cacheMs) assignment = cached.value;
    else {
      assignment = await opts.store.assignment(subject.userId);
      if (assignments.size > 5000) assignments.clear();
      assignments.set(subject.userId, { at: t, value: assignment });
    }
    return resolveEntitlements({ owner: false, assignment, now: t, rights });
  }

  async function reserveAi(subject: EntitlementSubject, e: Entitlements): Promise<AiReservation> {
    const periods = periodsAt(now());
    const allowance = e.quotas['ai.requests'];
    const input: ReserveInput = {
      userId: subject.userId, quota: 'ai.requests',
      windows: [{ period: periods.day.key, limit: finite(allowance.day) }, { period: periods.month.key, limit: finite(allowance.month) }],
      // Propriétaire : usage compté pour le suivi du coût, jamais plafonné, hors du total des clients
      global: e.owner ? null : { period: periods.day.key, limit: globalCap },
    };
    if (e.owner) {
      return {
        ok: true,
        settle: async succeeded => {
          if (succeeded) await opts.store.reserve(input).catch(() => { /* suivi du coût seulement : jamais bloquant pour le propriétaire */ });
        },
      };
    }
    const result = await opts.store.reserve(input);
    if (!('scope' in result)) {
      return {
        ok: true,
        settle: async succeeded => {
          if (succeeded) return;
          await opts.store.release(input).catch(() => log('Offres : appel IA non abouti, mais non rendu au compteur (base indisponible).'));
        },
      };
    }
    if (result.scope === 'global') {
      log(`Offres : plafond quotidien global des appels IA atteint (${globalCap}).`);
      return { ok: false, code: 'global_limit', period: 'day', resetsAt: periods.day.resetsAt, message: 'Les analyses IA sont suspendues jusqu\'à demain : le plafond quotidien du service est atteint.' };
    }
    const period = result.period === periods.month.key ? 'month' : 'day';
    const limit = finite(allowance[period]) ?? 0;
    return {
      ok: false, code: 'quota_exhausted', period, resetsAt: periods[period].resetsAt,
      message: period === 'day'
        ? `Limite atteinte : ${limit.toLocaleString('fr-FR')} analyses IA aujourd'hui pour ce compte, toutes fonctions confondues. Réessayez demain.`
        : `Limite atteinte : ${limit.toLocaleString('fr-FR')} analyses IA ce mois-ci pour ce compte, toutes fonctions confondues.`,
    };
  }

  /** Quotas du compte ; null si les compteurs sont illisibles (le résumé reste remis) */
  async function quotaStatus(subject: EntitlementSubject, e: Entitlements): Promise<QuotaStatus[] | null> {
    if (e.owner) return [];
    const periods = periodsAt(now());
    let used: Record<string, number>;
    try { used = await opts.store.usage(subject.userId, 'ai.requests', [periods.day.key, periods.month.key]); } catch { return null; }
    return (['day', 'month'] as const).map(period => {
      const limit = finite(e.quotas['ai.requests'][period]);
      const count = used[periods[period].key] ?? 0;
      return {
        id: 'ai.requests', label: QUOTA_LABELS['ai.requests'], period, limit, used: count,
        remaining: limit === null ? null : Math.max(limit - count, 0), resetsAt: new Date(periods[period].resetsAt).toISOString(),
      };
    });
  }

  const summary = async (subject: EntitlementSubject, e: Entitlements): Promise<PublicEntitlements> => publicSummary(e, await quotaStatus(subject, e));

  /** Attribution gardée d'un compte oubliée : la prochaine requête relit la base */
  const invalidate = (userId: string) => { assignments.delete(userId); };

  return { resolve, reserveAi, summary, datasets, invalidate };
}

export type EntitlementService = ReturnType<typeof createEntitlementService>;
