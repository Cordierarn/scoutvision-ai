/**
 * Tessera - droits de l'offre côté navigateur
 *
 * Le serveur calcule les droits du compte et les remet avec la session (/api/auth/session, champ `entitlements`) ;
 * ce module les garde pour l'interface. Il n'envoie jamais de nom d'offre au serveur et ne protège rien :
 * il évite de proposer une action que le serveur refuserait (fichier de données, appel IA) et explique pourquoi.
 * Sans droits remis (offres non appliquées, comptes historiques, mode local) : toutes les fonctions client sont
 * proposées, comme avant.
 */

import type { CustomerFeatureId } from '../server/entitlements/plans';

export type { CustomerFeatureId };

export interface ClientQuota {
  id: string;
  label: string;
  period: 'day' | 'month';
  /** null : sans limite */
  limit: number | null;
  used: number;
  remaining: number | null;
  resetsAt: string;
}

export interface ClientEntitlements {
  plan: string;
  label: string;
  features: Record<string, boolean>;
  data: { seasons: number | null; competitions: string[] | null };
  quotas: ClientQuota[] | null;
  upgrade: { eligible: boolean; plan: string | null; label: string | null };
  /** Fonctions indisponibles pour le moment, quelle que soit l'offre */
  pending: string[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Droits lus dans la réponse du serveur ; null si la forme n'est pas celle attendue */
export function parseEntitlements(value: unknown): ClientEntitlements | null {
  if (!isRecord(value) || typeof value.plan !== 'string' || typeof value.label !== 'string' || !isRecord(value.features)) return null;
  const data = isRecord(value.data) ? value.data : {};
  const upgrade = isRecord(value.upgrade) ? value.upgrade : {};
  const quotas = Array.isArray(value.quotas)
    ? value.quotas.filter(isRecord).map(q => ({
      id: String(q.id ?? ''), label: String(q.label ?? ''), period: q.period === 'month' ? 'month' as const : 'day' as const,
      limit: typeof q.limit === 'number' ? q.limit : null, used: typeof q.used === 'number' ? q.used : 0,
      remaining: typeof q.remaining === 'number' ? q.remaining : null, resetsAt: String(q.resetsAt ?? ''),
    }))
    : null;
  return {
    plan: value.plan, label: value.label,
    features: Object.fromEntries(Object.entries(value.features).map(([k, v]) => [k, v === true])),
    data: {
      seasons: typeof data.seasons === 'number' ? data.seasons : null,
      competitions: Array.isArray(data.competitions) ? data.competitions.filter((c): c is string => typeof c === 'string') : null,
    },
    quotas,
    upgrade: { eligible: upgrade.eligible === true, plan: typeof upgrade.plan === 'string' ? upgrade.plan : null, label: typeof upgrade.label === 'string' ? upgrade.label : null },
    pending: Array.isArray(value.pending) ? value.pending.filter((f): f is string => typeof f === 'string') : [],
  };
}

let current: ClientEntitlements | null = null;

/** Fixé par SessionGate avant le montage de l'application */
export function setEntitlements(e: ClientEntitlements | null): void { current = e; }
export const currentEntitlements = (): ClientEntitlements | null => current;

/** La fonction est-elle proposée à ce compte ? Sans droits remis : oui (le serveur reste seul juge). */
export const can = (feature: CustomerFeatureId, e: ClientEntitlements | null = current): boolean => (e ? e.features[feature] === true : true);

/** Phrase affichée à la place d'une fonction absente de l'offre (ou indisponible pour toutes les offres : `feature`) */
export function lockedMessage(featureLabel: string, e: ClientEntitlements | null = current, feature?: CustomerFeatureId): string {
  if (!e) return `${featureLabel} : fonction indisponible pour ce compte.`;
  // Aucune offre ne l'ouvre pour le moment : pas de renvoi vers une offre supérieure
  if (feature && e.pending.includes(feature)) return `${featureLabel} : fonction indisponible pour le moment.`;
  return e.upgrade.label
    ? `${featureLabel} : fonction incluse dans l'offre ${e.upgrade.label}, absente de l'offre ${e.label}.`
    : `${featureLabel} : fonction absente de l'offre ${e.label}.`;
}

/** Résumé du périmètre de données de l'offre ; null s'il est complet */
export function scopeSummary(e: ClientEntitlements | null = current): string | null {
  if (!e || (e.data.seasons === null && e.data.competitions === null)) return null;
  const parts: string[] = [];
  if (e.data.seasons !== null) parts.push(e.data.seasons === 1 ? 'saison en cours' : `${e.data.seasons.toLocaleString('fr-FR')} dernières saisons`);
  if (e.data.competitions !== null) parts.push(`${e.data.competitions.length.toLocaleString('fr-FR')} compétitions`);
  return parts.join(', ');
}
