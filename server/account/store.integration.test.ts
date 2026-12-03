/**
 * Comptes sur un vrai Postgres (jamais la production) : TESSERA_TEST_DATABASE_URL, bases créées puis supprimées.
 * Le schéma auth de Supabase est simulé par ses colonnes lues par Tessera (les essais de bout en bout contre
 * Supabase Auth réel utilisent son propre schéma, voir docs/authentication.md).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../db/client';
import { loadMigrations, migrate } from '../db/migrations';
import { runAdmin } from './adminCli';
import { createPkceFlowStore, newFlowId, postgresFlowTable } from './pkceFlows';
import { AdminError, adminFindUser, adminGrantOwner, adminRevokeOwner, adminSetStatus, postgresAccountStore } from './store';

const ADMIN_URL = process.env.TESSERA_TEST_DATABASE_URL;
const REQUIRED = /^(1|true)$/i.test(process.env.TESSERA_REQUIRE_DB_TESTS ?? '');
if (!ADMIN_URL && REQUIRED) throw new Error('TESSERA_REQUIRE_DB_TESTS=1 mais TESSERA_TEST_DATABASE_URL est absente.');

const MIGRATIONS = path.resolve(__dirname, '../../db/migrations');
const AUTH_STUB = `
  create schema if not exists auth;
  create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, banned_until timestamptz, deleted_at timestamptz,
    raw_user_meta_data jsonb not null default '{}', created_at timestamptz not null default now());
  create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users (id) on delete cascade, not_after timestamptz,
    created_at timestamptz not null default now());`;

describe.skipIf(!ADMIN_URL)('comptes sur un vrai Postgres', () => {
  const admin = ADMIN_URL ? postgres(ADMIN_URL, { max: 1, onnotice: () => {} }) : null;
  const created: string[] = [];
  let db: Database;

  async function freshDatabase(withAuth: boolean): Promise<Database> {
    const name = `tessera_comptes_${randomBytes(5).toString('hex')}`;
    await admin!.unsafe(`create database ${name}`);
    created.push(name);
    const u = new URL(ADMIN_URL!); u.pathname = `/${name}`;
    const d = createDatabase({ url: u.toString(), poolMax: 2, ssl: 'disable', prepare: true, connectTimeoutSeconds: 5, statementTimeoutMs: 10_000 });
    if (withAuth) await d.sql.unsafe(AUTH_STUB).simple();
    await migrate(d.sql, loadMigrations(MIGRATIONS));
    return d;
  }

  const addUser = async (over: { email?: string; confirmed?: boolean; banned?: boolean; deleted?: boolean; name?: string } = {}) => {
    const id = randomUUID();
    const email = over.email ?? `${randomBytes(4).toString('hex')}@exemple.invalid`;
    await db.sql`insert into auth.users (id, email, email_confirmed_at, banned_until, deleted_at, raw_user_meta_data)
      values (${id}, ${email}, ${over.confirmed === false ? null : new Date()}, ${over.banned ? new Date(Date.now() + 86_400_000) : null},
              ${over.deleted ? new Date() : null}, ${db.sql.json({ display_name: over.name ?? 'Scout Fictif' })})`;
    return { id, email };
  };
  const addSession = async (userId: string, notAfter?: Date) => {
    const id = randomUUID();
    await db.sql`insert into auth.sessions (id, user_id, not_after) values (${id}, ${userId}, ${notAfter ?? null})`;
    return id;
  };

  beforeAll(async () => {
    for (const role of ['anon', 'authenticated']) {
      await admin!.unsafe(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${role}') then create role ${role} nologin; end if; end $$;`);
    }
    db = await freshDatabase(true);
  });
  afterAll(async () => {
    await db?.close();
    for (const name of created) await admin!.unsafe(`drop database if exists ${name} with (force)`).catch(() => {});
    await admin!.end();
  });

  describe('migration 0002', () => {
    it('tables, contraintes, RLS ; clé étrangère vers auth.users sur Supabase ; rôles du navigateur sans droit', async () => {
      const [t] = await db.sql<{ fk: boolean; rls_profiles: boolean; rls_owners: boolean; anon_select: boolean; auth_insert: boolean }[]>`
        select exists (select 1 from pg_constraint where conname = 'profiles_user_id_auth_users_fk') as fk,
               (select relrowsecurity from pg_class where oid = 'tessera.profiles'::regclass) as rls_profiles,
               (select relrowsecurity from pg_class where oid = 'tessera.owners'::regclass) as rls_owners,
               has_table_privilege('anon', 'tessera.profiles', 'SELECT') as anon_select,
               has_table_privilege('authenticated', 'tessera.owners', 'INSERT') as auth_insert`;
      expect(t).toEqual({ fk: true, rls_profiles: true, rls_owners: true, anon_select: false, auth_insert: false });
    });

    it('sans schéma auth (CI, base locale) : appliquée sans clé étrangère', async () => {
      const plain = await freshDatabase(false);
      const [{ fk }] = await plain.sql<{ fk: boolean }[]>`select exists (select 1 from pg_constraint where conname = 'profiles_user_id_auth_users_fk') as fk`;
      expect(fk).toBe(false);
      await plain.close();
    });

    it('contraintes : statut, longueur du nom, un seul propriétaire (index unique)', async () => {
      const a = await addUser(); const b = await addUser();
      await db.sql`insert into tessera.profiles (user_id) values (${a.id}), (${b.id})`;
      await expect(db.sql`update tessera.profiles set account_status = 'admin' where user_id = ${a.id}`).rejects.toThrow();
      await expect(db.sql`update tessera.profiles set display_name = ${'x'.repeat(81)} where user_id = ${a.id}`).rejects.toThrow();
      await db.sql`insert into tessera.owners (user_id, granted_by) values (${a.id}, 'test')`;
      await expect(db.sql`insert into tessera.owners (user_id, granted_by) values (${b.id}, 'test')`).rejects.toThrow(/owners_un_seul/);
      await db.sql`delete from tessera.owners where user_id = ${a.id}`;
    });

    it('compte supprimé dans Supabase Auth : profil et rôle supprimés avec lui', async () => {
      const a = await addUser();
      await db.sql`insert into tessera.profiles (user_id) values (${a.id})`;
      await db.sql`insert into tessera.owners (user_id, granted_by) values (${a.id}, 'test')`;
      await db.sql`delete from auth.users where id = ${a.id}`;
      const [{ n }] = await db.sql<{ n: number }[]>`select (select count(*) from tessera.profiles where user_id = ${a.id})::int + (select count(*) from tessera.owners where user_id = ${a.id})::int as n`;
      expect(n).toBe(0);
    });
  });

  describe('état d\'un compte (chaque requête)', () => {
    it('premier usage : profil créé « en attente », nom repris de l\'inscription (nettoyé)', async () => {
      const a = await addUser({ name: '  Nom\u0007 Fictif  ' });
      const s = await addSession(a.id);
      const state = await postgresAccountStore(db.sql).state(a.id, s);
      expect(state).toEqual({ email: a.email, emailConfirmed: true, blocked: false, sessionActive: true, displayName: 'Nom Fictif', status: 'pending', owner: false });
    });

    it('session supprimée (déconnexion) ou expirée (not_after) : inactive', async () => {
      const store = postgresAccountStore(db.sql);
      const a = await addUser();
      const s = await addSession(a.id);
      await db.sql`delete from auth.sessions where id = ${s}`;
      expect((await store.state(a.id, s))?.sessionActive).toBe(false);
      const old = await addSession(a.id, new Date(Date.now() - 1000));
      expect((await store.state(a.id, old))?.sessionActive).toBe(false);
      // Session d'un autre compte : jamais acceptée
      const b = await addUser();
      const other = await addSession(b.id);
      expect((await store.state(a.id, other))?.sessionActive).toBe(false);
    });

    it('banni, supprimé, adresse non confirmée, inconnu, identifiants invalides', async () => {
      const store = postgresAccountStore(db.sql);
      const banned = await addUser({ banned: true });
      expect((await store.state(banned.id, await addSession(banned.id)))?.blocked).toBe(true);
      const deleted = await addUser({ deleted: true });
      expect((await store.state(deleted.id, await addSession(deleted.id)))?.blocked).toBe(true);
      const unconfirmed = await addUser({ confirmed: false });
      expect((await store.state(unconfirmed.id, await addSession(unconfirmed.id)))?.emailConfirmed).toBe(false);
      expect(await store.state(randomUUID(), randomUUID())).toBeNull();
      expect(await store.state('pas-un-uuid', randomUUID())).toBeNull();
    });

    it('nom affiché modifié : nettoyé, 80 caractères au plus', async () => {
      const store = postgresAccountStore(db.sql);
      const a = await addUser();
      const s = await addSession(a.id);
      await store.state(a.id, s);
      await store.updateDisplayName(a.id, `  ${'é'.repeat(100)}  `);
      expect((await store.state(a.id, s))?.displayName).toBe('é'.repeat(80));
    });
  });

  describe('administration', () => {
    it('activation : adresse confirmée exigée ; recherche par e-mail insensible à la casse', async () => {
      const unconfirmed = await addUser({ confirmed: false });
      await expect(adminSetStatus(db.sql, unconfirmed.id, 'active')).rejects.toThrow(AdminError);
      const a = await addUser({ email: 'Majuscules@Exemple.invalid' });
      expect((await adminSetStatus(db.sql, a.id, 'active')).status).toBe('active');
      expect((await adminFindUser(db.sql, 'majuscules@exemple.invalid'))?.id).toBe(a.id);
    });

    it('propriétaire : par uuid seulement, adresse confirmée, un seul, retrait ; suspension du propriétaire refusée', async () => {
      await db.sql`delete from tessera.owners`;
      const a = await addUser(); const b = await addUser(); const unconfirmed = await addUser({ confirmed: false });
      await expect(adminGrantOwner(db.sql, a.email, 'test')).rejects.toThrow(/uuid/);
      await expect(adminGrantOwner(db.sql, unconfirmed.id, 'test')).rejects.toThrow(/non confirmée/);
      const owner = await adminGrantOwner(db.sql, a.id, 'opérateur fictif', 'essai');
      expect(owner).toMatchObject({ owner: true, status: 'active' });
      await expect(adminGrantOwner(db.sql, b.id, 'test')).rejects.toThrow(/déjà désigné/);
      await expect(adminSetStatus(db.sql, a.id, 'suspended')).rejects.toThrow(/propriétaire/);
      expect(await adminRevokeOwner(db.sql, a.id)).toBe(true);
      expect(await adminRevokeOwner(db.sql, a.id)).toBe(false);
      expect((await adminGrantOwner(db.sql, b.id, 'test')).owner).toBe(true);
      await adminRevokeOwner(db.sql, b.id);
    });

    it('outil en ligne de commande : usage, show, grant-owner exige --by et un uuid', async () => {
      const a = await addUser();
      const logs: string[] = [];
      const log = (m: string) => logs.push(m);
      expect(await runAdmin(db.sql, [], log)).toBe(2);
      expect(await runAdmin(db.sql, ['show', a.email], log)).toBe(0);
      // Deux lignes : le compte, puis son offre et son usage
      expect(logs.at(-2)).toContain(a.id);
      expect(logs.at(-1)).toContain('offre Free');
      expect(await runAdmin(db.sql, ['grant-owner', a.id], log)).toBe(2);
      expect(await runAdmin(db.sql, ['grant-owner', a.email, '--by', 'x'], log)).toBe(1);
      expect(await runAdmin(db.sql, ['activate', a.id], log)).toBe(0);
      expect(await runAdmin(db.sql, ['show', randomUUID()], log)).toBe(1);
    });
  });
  describe('flux PKCE des liens d\'e-mail (migration 0003)', () => {
    const material = { sdkFlowId: 'flux-sdk-fictif', entries: { 'tessera-flow-flux-sdk-fictif-code-verifier': 'verificateur-fictif-0123456789-abcdefghijklmnop' } };

    it('table protégée : RLS active, rôles du navigateur sans droit', async () => {
      const [t] = await db.sql<{ rls: boolean; anon_select: boolean; auth_select: boolean; auth_delete: boolean }[]>`
        select (select relrowsecurity from pg_class where oid = 'tessera.auth_flows'::regclass) as rls,
               has_table_privilege('anon', 'tessera.auth_flows', 'SELECT') as anon_select,
               has_table_privilege('authenticated', 'tessera.auth_flows', 'SELECT') as auth_select,
               has_table_privilege('authenticated', 'tessera.auth_flows', 'DELETE') as auth_delete`;
      expect(t).toEqual({ rls: true, anon_select: false, auth_select: false, auth_delete: false });
    });

    it('enregistrement chiffré, lecture à usage unique, identifiant absent de la base', async () => {
      const store = createPkceFlowStore(postgresFlowTable(db.sql));
      const f = newFlowId();
      await store.save(f, 'recovery', material, 3600_000);
      const rows = await db.sql<{ id_hash: string; kind: string; payload: string }[]>`select id_hash, kind, payload from tessera.auth_flows`;
      const row = rows.find(r => r.kind === 'recovery')!;
      expect(row.id_hash).not.toBe(f);
      expect(JSON.stringify(rows)).not.toContain('verificateur-fictif');
      expect(JSON.stringify(rows)).not.toContain(f);
      expect(await store.take(f)).toEqual({ kind: 'recovery', material, expired: false });
      expect(await store.take(f)).toBeNull();
    });

    it('lectures concurrentes du même lien : une seule réussit', async () => {
      const store = createPkceFlowStore(postgresFlowTable(db.sql));
      const f = newFlowId();
      await store.save(f, 'signup', material, 3600_000);
      const results = await Promise.all([store.take(f), store.take(f), store.take(f)]);
      expect(results.filter(Boolean)).toHaveLength(1);
    });

    it('expiration signalée, puis purge des flux expirés depuis plus d\'un jour', async () => {
      let t = Date.UTC(2026, 0, 10, 12);
      const store = createPkceFlowStore(postgresFlowTable(db.sql), () => t);
      const old = newFlowId();
      const late = newFlowId();
      await store.save(old, 'signup', material, 60_000);
      await store.save(late, 'signup', material, 60_000);
      t += 2 * 60_000;
      expect(await store.take(late)).toMatchObject({ expired: true });
      t += 2 * 24 * 3600_000;
      await store.save(newFlowId(), 'signup', material, 60_000);
      expect(await store.take(old)).toBeNull();
    });
  });
});
