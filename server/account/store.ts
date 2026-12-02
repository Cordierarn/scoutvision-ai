/**
 * Tessera - comptes : requêtes en base (Supabase Postgres), serveur uniquement
 *
 * - État d'un compte pour une requête : session encore présente dans auth.sessions (la déconnexion, la
 *   déconnexion partout, un mot de passe changé ou une limite de durée la suppriment), adresse confirmée,
 *   compte banni ou supprimé, statut du profil, propriétaire. Une seule requête indexée par clé primaire.
 * - Profil créé au premier usage vérifié (statut « pending » : aucun accès aux données football).
 * - Administration (outil en ligne de commande) : par uuid uniquement pour tout ce qui donne des droits.
 * Les tables d'authentification (auth.users, auth.sessions) appartiennent à Supabase Auth : elles ne sont
 * que lues, jamais modifiées par Tessera.
 */

import type { Sql } from '../db/client';

export type AccountStatus = 'pending' | 'active' | 'suspended';
export const ACCOUNT_STATUSES: AccountStatus[] = ['pending', 'active', 'suspended'];
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_DISPLAY_NAME = 80;

export interface AccountState {
  email: string;
  emailConfirmed: boolean;
  /** Compte banni (banned_until dans le futur) ou supprimé */
  blocked: boolean;
  sessionActive: boolean;
  displayName: string;
  status: AccountStatus;
  owner: boolean;
}

export interface AccountStore {
  /** État du compte et de la session ; null si le compte n'existe pas (ou plus) */
  state(userId: string, sessionId: string): Promise<AccountState | null>;
  updateDisplayName(userId: string, displayName: string): Promise<void>;
}

/** Nom affiché : espaces normalisés, caractères de contrôle retirés, 80 caractères au plus */
export function cleanDisplayName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_DISPLAY_NAME);
}

interface StateRow {
  email: string | null;
  email_confirmed: boolean;
  blocked: boolean;
  session_active: boolean;
  meta_name: string | null;
  display_name: string | null;
  account_status: AccountStatus | null;
  owner: boolean;
}

export function postgresAccountStore(sql: Sql): AccountStore {
  return {
    async state(userId, sessionId) {
      if (!UUID_PATTERN.test(userId) || !UUID_PATTERN.test(sessionId)) return null;
      const rows = await sql<StateRow[]>`
        select u.email,
               u.email_confirmed_at is not null as email_confirmed,
               (u.deleted_at is not null or (u.banned_until is not null and u.banned_until > now())) as blocked,
               exists (
                 select 1 from auth.sessions s
                  where s.id = ${sessionId}::uuid and s.user_id = u.id and (s.not_after is null or s.not_after > now())
               ) as session_active,
               u.raw_user_meta_data ->> 'display_name' as meta_name,
               p.display_name, p.account_status,
               (o.user_id is not null) as owner
          from auth.users u
          left join tessera.profiles p on p.user_id = u.id
          left join tessera.owners o on o.user_id = u.id
         where u.id = ${userId}::uuid`;
      const row = rows[0];
      if (!row) return null;
      let displayName = row.display_name;
      let status = row.account_status;
      if (status === null) {
        // Premier usage vérifié : profil en attente (aucun accès aux données tant que le statut n'est pas « active »)
        displayName = cleanDisplayName(row.meta_name);
        await sql`insert into tessera.profiles (user_id, display_name) values (${userId}::uuid, ${displayName}) on conflict (user_id) do nothing`;
        const [created] = await sql<{ display_name: string; account_status: AccountStatus }[]>`select display_name, account_status from tessera.profiles where user_id = ${userId}::uuid`;
        displayName = created.display_name;
        status = created.account_status;
      }
      return {
        email: row.email ?? '',
        emailConfirmed: row.email_confirmed,
        blocked: row.blocked,
        sessionActive: row.session_active,
        displayName: displayName ?? '',
        status,
        owner: row.owner,
      };
    },
    async updateDisplayName(userId, displayName) {
      await sql`update tessera.profiles set display_name = ${cleanDisplayName(displayName)}, updated_at = now() where user_id = ${userId}::uuid`;
    },
  };
}

// ============================================
// ADMINISTRATION (outil en ligne de commande)
// ============================================

export interface AdminUser { id: string; email: string; emailConfirmed: boolean; status: AccountStatus | null; owner: boolean; createdAt: string }

export class AdminError extends Error {
  constructor(message: string) { super(message); this.name = 'AdminError'; }
}

const assertUuid = (id: string) => { if (!UUID_PATTERN.test(id)) throw new AdminError('Identifiant de compte invalide (uuid attendu).'); };

async function readUser(sql: Sql, where: { id?: string; email?: string }): Promise<AdminUser | null> {
  const rows = await sql<{ id: string; email: string | null; email_confirmed: boolean; account_status: AccountStatus | null; owner: boolean; created_at: Date }[]>`
    select u.id, u.email, u.email_confirmed_at is not null as email_confirmed, p.account_status, (o.user_id is not null) as owner, u.created_at
      from auth.users u
      left join tessera.profiles p on p.user_id = u.id
      left join tessera.owners o on o.user_id = u.id
     where ${where.id ? sql`u.id = ${where.id}::uuid` : sql`lower(u.email) = lower(${where.email ?? ''})`}
       and u.deleted_at is null`;
  const r = rows[0];
  return r ? { id: r.id, email: r.email ?? '', emailConfirmed: r.email_confirmed, status: r.account_status, owner: r.owner, createdAt: r.created_at.toISOString() } : null;
}

export const adminFindUser = (sql: Sql, query: string) => (UUID_PATTERN.test(query) ? readUser(sql, { id: query }) : readUser(sql, { email: query.trim() }));

/** Statut d'accès d'un compte (par uuid) ; crée le profil s'il manque */
export async function adminSetStatus(sql: Sql, userId: string, status: AccountStatus): Promise<AdminUser> {
  assertUuid(userId);
  if (!ACCOUNT_STATUSES.includes(status)) throw new AdminError('Statut inconnu (pending, active, suspended).');
  const user = await readUser(sql, { id: userId });
  if (!user) throw new AdminError('Compte introuvable.');
  if (status === 'active' && !user.emailConfirmed) throw new AdminError('Adresse e-mail non confirmée : activation refusée.');
  if (status !== 'active' && user.owner) throw new AdminError('Compte propriétaire : retirer d\'abord le rôle de propriétaire.');
  await sql`insert into tessera.profiles (user_id, account_status) values (${userId}::uuid, ${status})
            on conflict (user_id) do update set account_status = excluded.account_status, updated_at = now()`;
  return (await readUser(sql, { id: userId }))!;
}

/**
 * Désigne le propriétaire (par uuid seulement) : compte existant, adresse confirmée ; profil activé.
 * Un seul propriétaire : refus s'il en existe déjà un autre.
 */
export async function adminGrantOwner(sql: Sql, userId: string, grantedBy: string, note?: string): Promise<AdminUser> {
  assertUuid(userId);
  const by = grantedBy.trim().slice(0, 120);
  if (!by) throw new AdminError('Auteur de l\'attribution requis.');
  return sql.begin(async tx => {
    const user = await readUser(tx as unknown as Sql, { id: userId });
    if (!user) throw new AdminError('Compte introuvable.');
    if (!user.emailConfirmed) throw new AdminError('Adresse e-mail non confirmée : attribution refusée.');
    const [other] = await tx<{ user_id: string }[]>`select user_id from tessera.owners where user_id <> ${userId}::uuid`;
    if (other) throw new AdminError('Un propriétaire est déjà désigné : le retirer d\'abord.');
    await tx`insert into tessera.profiles (user_id, account_status) values (${userId}::uuid, 'active')
             on conflict (user_id) do update set account_status = 'active', updated_at = now()`;
    await tx`insert into tessera.owners (user_id, granted_by, note) values (${userId}::uuid, ${by}, ${note?.slice(0, 500) ?? null})
             on conflict (user_id) do nothing`;
    return (await readUser(tx as unknown as Sql, { id: userId }))!;
  });
}

export async function adminRevokeOwner(sql: Sql, userId: string): Promise<boolean> {
  assertUuid(userId);
  const rows = await sql`delete from tessera.owners where user_id = ${userId}::uuid returning user_id`;
  return rows.length > 0;
}
