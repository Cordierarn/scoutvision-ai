/**
 * Tessera - attributions d'offre et compteurs d'usage (quotas), serveur uniquement
 *
 * - Périodes en heure de Paris : jour « D:2026-12-03 », mois « M:2026-12 ». Un compteur repart de zéro avec
 *   une nouvelle clé de période ; rien n'est effacé.
 * - Réservation atomique : chaque compteur est augmenté par une instruction conditionnelle
 *   (`… do update … where used < limite`) dans une seule transaction avec le plafond global. Deux requêtes
 *   simultanées, deux onglets ou un redémarrage du serveur ne permettent pas de dépasser la limite.
 * - Un appel réservé puis non abouti (erreur du fournisseur, requête refusée) est rendu ; si le serveur
 *   s'arrête entre les deux, l'appel reste compté : l'erreur est toujours du côté du coût protégé.
 * - Mémoire (`memoryUsageStore`) : même contrat, pour les tests du garde ; jamais en production.
 */

import type { Sql } from '../db/client';
import type { Allowance, PlanAssignment, QuotaId } from './plans';

// ============================================
// PÉRIODES (heure de Paris)
// ============================================

const PARIS_PARTS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

function parisParts(at: number) {
  const parts = Object.fromEntries(PARIS_PARTS.formatToParts(at).map(p => [p.type, p.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second) };
}
/** Décalage de Paris par rapport à UTC à cet instant (ms) */
function parisOffset(at: number) {
  const p = parisParts(at);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000;
}
/** Instant UTC d'une heure murale de Paris à minuit */
function parisMidnight(year: number, monthIndex: number, day: number) {
  const wall = Date.UTC(year, monthIndex, day);
  // Deux passes : le décalage peut changer entre l'estimation et l'instant visé (changement d'heure)
  const guess = wall - parisOffset(wall);
  return wall - parisOffset(guess);
}

const pad = (n: number) => String(n).padStart(2, '0');

export interface Periods {
  day: { key: string; resetsAt: number };
  month: { key: string; resetsAt: number };
}

export function periodsAt(now: number): Periods {
  const p = parisParts(now);
  return {
    day: { key: `D:${p.year}-${pad(p.month)}-${pad(p.day)}`, resetsAt: parisMidnight(p.year, p.month - 1, p.day + 1) },
    month: { key: `M:${p.year}-${pad(p.month)}`, resetsAt: parisMidnight(p.year, p.month, 1) },
  };
}

// ============================================
// CONTRAT
// ============================================

/** Compteur à augmenter ; limite null : compté sans plafond */
export interface CounterWindow { period: string; limit: number | null }

export interface ReserveInput {
  userId: string;
  quota: QuotaId;
  windows: CounterWindow[];
  /** Plafond de l'ensemble des comptes clients ; null : non compté dans le total (propriétaire) */
  global: CounterWindow | null;
}

export type ReserveResult = { ok: true } | { ok: false; scope: 'user' | 'global'; period: string };

export interface UsageStore {
  /** Offre attribuée au compte ; null sans ligne */
  assignment(userId: string): Promise<PlanAssignment | null>;
  /** Réserve une unité sur tous les compteurs, ou aucune */
  reserve(input: ReserveInput): Promise<ReserveResult>;
  /** Rend une unité réservée (appel non abouti) */
  release(input: ReserveInput): Promise<void>;
  /** Usage du compte par clé de période */
  usage(userId: string, quota: QuotaId, periods: string[]): Promise<Record<string, number>>;
}

export const finite = (a: Allowance): number | null => (a === 'unlimited' ? null : a);

// ============================================
// POSTGRES
// ============================================

class Exhausted extends Error {
  constructor(public readonly scope: 'user' | 'global', public readonly period: string) { super('quota'); }
}

export function postgresUsageStore(sql: Sql): UsageStore {
  return {
    async assignment(userId) {
      const rows = await sql<{ plan: string; valid_until: Date | null }[]>`
        select plan, valid_until from tessera.plan_assignments where user_id = ${userId}::uuid`;
      const row = rows[0];
      return row ? { plan: row.plan, validUntil: row.valid_until ? row.valid_until.getTime() : null } : null;
    },

    async reserve({ userId, quota, windows, global }) {
      if (windows.some(w => w.limit !== null && w.limit <= 0)) return { ok: false, scope: 'user', period: windows.find(w => w.limit !== null && w.limit <= 0)!.period };
      if (global && global.limit !== null && global.limit <= 0) return { ok: false, scope: 'global', period: global.period };
      try {
        await sql.begin(async tx => {
          // Ordre fixe (compteurs du compte, puis total) : aucune attente croisée entre deux comptes
          for (const w of windows) {
            const rows = await tx`
              insert into tessera.usage_counters as c (user_id, feature, period, used) values (${userId}::uuid, ${quota}, ${w.period}, 1)
              on conflict (user_id, feature, period) do update set used = c.used + 1, updated_at = now()
              where ${w.limit === null ? tx`true` : tx`c.used < ${w.limit}`}
              returning used`;
            if (rows.length === 0) throw new Exhausted('user', w.period);
          }
          if (global) {
            const rows = await tx`
              insert into tessera.usage_totals as t (feature, period, used) values (${quota}, ${global.period}, 1)
              on conflict (feature, period) do update set used = t.used + 1, updated_at = now()
              where ${global.limit === null ? tx`true` : tx`t.used < ${global.limit}`}
              returning used`;
            if (rows.length === 0) throw new Exhausted('global', global.period);
          }
        });
        return { ok: true };
      } catch (error) {
        if (error instanceof Exhausted) return { ok: false, scope: error.scope, period: error.period };
        throw error;
      }
    },

    async release({ userId, quota, windows, global }) {
      await sql.begin(async tx => {
        for (const w of windows) {
          await tx`update tessera.usage_counters set used = greatest(used - 1, 0), updated_at = now()
                    where user_id = ${userId}::uuid and feature = ${quota} and period = ${w.period}`;
        }
        if (global) await tx`update tessera.usage_totals set used = greatest(used - 1, 0), updated_at = now() where feature = ${quota} and period = ${global.period}`;
      });
    },

    async usage(userId, quota, periods) {
      const rows = await sql<{ period: string; used: number }[]>`
        select period, used from tessera.usage_counters where user_id = ${userId}::uuid and feature = ${quota} and period in ${sql(periods)}`;
      return Object.fromEntries(rows.map(r => [r.period, r.used]));
    },
  };
}

// ============================================
// MÉMOIRE (tests)
// ============================================

export function memoryUsageStore(assignments: Map<string, PlanAssignment> = new Map()) {
  const counters = new Map<string, number>();
  const totals = new Map<string, number>();
  const key = (userId: string, quota: string, period: string) => `${userId}|${quota}|${period}`;
  const store: UsageStore & { assignments: Map<string, PlanAssignment>; counters: Map<string, number>; totals: Map<string, number>; fail: boolean } = {
    assignments, counters, totals, fail: false,
    async assignment(userId) {
      if (store.fail) throw new Error('base indisponible');
      return assignments.get(userId) ?? null;
    },
    async reserve({ userId, quota, windows, global }) {
      if (store.fail) throw new Error('base indisponible');
      for (const w of windows) if (w.limit !== null && (counters.get(key(userId, quota, w.period)) ?? 0) >= w.limit) return { ok: false, scope: 'user', period: w.period };
      if (global && global.limit !== null && (totals.get(`${quota}|${global.period}`) ?? 0) >= global.limit) return { ok: false, scope: 'global', period: global.period };
      for (const w of windows) counters.set(key(userId, quota, w.period), (counters.get(key(userId, quota, w.period)) ?? 0) + 1);
      if (global) totals.set(`${quota}|${global.period}`, (totals.get(`${quota}|${global.period}`) ?? 0) + 1);
      return { ok: true };
    },
    async release({ userId, quota, windows, global }) {
      if (store.fail) throw new Error('base indisponible');
      for (const w of windows) counters.set(key(userId, quota, w.period), Math.max((counters.get(key(userId, quota, w.period)) ?? 0) - 1, 0));
      if (global) totals.set(`${quota}|${global.period}`, Math.max((totals.get(`${quota}|${global.period}`) ?? 0) - 1, 0));
    },
    async usage(userId, quota, periods) {
      if (store.fail) throw new Error('base indisponible');
      return Object.fromEntries(periods.map(p => [p, counters.get(key(userId, quota, p)) ?? 0]).filter(([, used]) => (used as number) > 0));
    },
  };
  return store;
}
