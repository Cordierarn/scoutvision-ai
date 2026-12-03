/**
 * Tessera - attribution d'une offre à un compte (outil d'administration, opérateur avec accès à la base)
 *
 * Seule voie d'écriture de tessera.plan_assignments tant que la facturation n'existe pas : aucune route HTTP
 * ne modifie une offre. Le compte se désigne par son uuid ; l'offre doit exister dans le catalogue du serveur.
 */

import type { Sql } from '../db/client';
import { AdminError, UUID_PATTERN, adminFindUser } from '../account/store';
import { PLANS, isPlanId, resolveEntitlements, type PlanId } from './plans';
import { periodsAt } from './usage';

export interface AdminPlan {
  /** Offre effective (après échéance et offre par défaut) */
  effective: string;
  label: string;
  /** Ligne d'attribution ; null : aucune (offre par défaut) */
  assigned: { plan: string; source: string; validUntil: string | null; assignedBy: string } | null;
  usage: { day: number; month: number };
}

const assertUuid = (id: string) => { if (!UUID_PATTERN.test(id)) throw new AdminError('Identifiant de compte invalide (uuid attendu).'); };

/** Fin de validité : date AAAA-MM-JJ (fin de cette journée, UTC) ou instant ISO 8601 ; dans le futur */
export function parseUntil(value: string, now: number): Date {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T23:59:59.999Z`) : new Date(value);
  if (Number.isNaN(date.getTime())) throw new AdminError('Échéance illisible (AAAA-MM-JJ attendu).');
  if (date.getTime() <= now) throw new AdminError('Échéance déjà passée.');
  return date;
}

export async function adminPlanOf(sql: Sql, userId: string, now = Date.now()): Promise<AdminPlan> {
  assertUuid(userId);
  const [row] = await sql<{ plan: string; source: string; valid_until: Date | null; assigned_by: string }[]>`
    select plan, source, valid_until, assigned_by from tessera.plan_assignments where user_id = ${userId}::uuid`;
  const [owner] = await sql<{ user_id: string }[]>`select user_id from tessera.owners where user_id = ${userId}::uuid`;
  const e = resolveEntitlements({ owner: !!owner, assignment: row ? { plan: row.plan, validUntil: row.valid_until ? row.valid_until.getTime() : null } : null, now });
  const periods = periodsAt(now);
  const counters = await sql<{ period: string; used: number }[]>`
    select period, used from tessera.usage_counters where user_id = ${userId}::uuid and feature = 'ai.requests' and period in ${sql([periods.day.key, periods.month.key])}`;
  const used = Object.fromEntries(counters.map(c => [c.period, c.used]));
  return {
    effective: e.plan, label: e.label,
    assigned: row ? { plan: row.plan, source: row.source, validUntil: row.valid_until ? row.valid_until.toISOString() : null, assignedBy: row.assigned_by } : null,
    usage: { day: used[periods.day.key] ?? 0, month: used[periods.month.key] ?? 0 },
  };
}

/** Attribue une offre du catalogue à un compte existant (par uuid) ; remplace l'attribution précédente */
export async function adminSetPlan(sql: Sql, userId: string, plan: string, options: { by: string; until?: string; note?: string; now?: number }): Promise<AdminPlan> {
  assertUuid(userId);
  if (!isPlanId(plan)) throw new AdminError(`Offre inconnue (attendu : ${Object.keys(PLANS).join(', ')}).`);
  const by = options.by.trim().slice(0, 120);
  if (!by) throw new AdminError('Auteur de l\'attribution requis.');
  const now = options.now ?? Date.now();
  const until = options.until ? parseUntil(options.until, now) : null;
  const user = await adminFindUser(sql, userId);
  if (!user) throw new AdminError('Compte introuvable.');
  // Profil créé s'il manque (statut « pending » : l'offre ne donne aucun accès tant que le compte n'est pas activé)
  await sql`insert into tessera.profiles (user_id) values (${userId}::uuid) on conflict (user_id) do nothing`;
  await sql`
    insert into tessera.plan_assignments (user_id, plan, source, valid_until, assigned_by, note)
    values (${userId}::uuid, ${plan as PlanId}, 'manual', ${until}, ${by}, ${options.note?.slice(0, 500) ?? null})
    on conflict (user_id) do update set plan = excluded.plan, source = excluded.source, valid_until = excluded.valid_until,
      assigned_by = excluded.assigned_by, note = excluded.note, updated_at = now()`;
  return adminPlanOf(sql, userId, now);
}

/** Retire l'attribution : le compte revient à l'offre par défaut */
export async function adminClearPlan(sql: Sql, userId: string): Promise<boolean> {
  assertUuid(userId);
  const rows = await sql`delete from tessera.plan_assignments where user_id = ${userId}::uuid returning user_id`;
  return rows.length > 0;
}
