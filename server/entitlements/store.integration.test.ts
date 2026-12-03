/**
 * Offres et quotas sur un vrai Postgres (jamais la production) : TESSERA_TEST_DATABASE_URL, bases créées puis
 * supprimées. Concurrence réelle (plusieurs connexions), persistance après « redémarrage » (nouveau pool),
 * isolation entre comptes, outil d'administration. Comptes fictifs (@exemple.invalid).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runAdmin } from '../account/adminCli';
import { AdminError, adminGrantOwner } from '../account/store';
import { createDatabase, type Database } from '../db/client';
import { loadMigrations, migrate } from '../db/migrations';
import { adminClearPlan, adminPlanOf, adminSetPlan } from './admin';
import { createEntitlementService } from './service';
import { periodsAt, postgresUsageStore, type ReserveInput } from './usage';
import { createFixtureData } from './fixtures.testutil';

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
const NOW = Date.UTC(2026, 11, 3, 12);
const DAY = 'D:2026-12-03';
const MONTH = 'M:2026-12';

describe.skipIf(!ADMIN_URL)('offres et quotas sur un vrai Postgres', () => {
  const admin = ADMIN_URL ? postgres(ADMIN_URL, { max: 1, onnotice: () => {} }) : null;
  let name: string;
  let url: string;
  let db: Database;

  const connect = (poolMax: number) => createDatabase({ url, poolMax, ssl: 'disable', prepare: true, connectTimeoutSeconds: 5, statementTimeoutMs: 15_000 });
  const addUser = async (status: 'active' | 'pending' = 'active') => {
    const id = randomUUID();
    await db.sql`insert into auth.users (id, email, email_confirmed_at) values (${id}, ${`${randomBytes(4).toString('hex')}@exemple.invalid`}, now())`;
    await db.sql`insert into tessera.profiles (user_id, account_status) values (${id}, ${status})`;
    return id;
  };
  const input = (userId: string, day: number | null, month: number | null, global: number | null | undefined = undefined, period = DAY): ReserveInput => ({
    userId, quota: 'ai.requests', windows: [{ period, limit: day }, { period: MONTH, limit: month }],
    global: global === undefined ? null : { period, limit: global },
  });
  const used = async (userId: string, period: string) => (await db.sql<{ used: number }[]>`select used from tessera.usage_counters where user_id = ${userId} and period = ${period}`)[0]?.used ?? 0;
  const total = async (period: string) => (await db.sql<{ used: number }[]>`select used from tessera.usage_totals where period = ${period}`)[0]?.used ?? 0;

  beforeAll(async () => {
    for (const role of ['anon', 'authenticated']) {
      await admin!.unsafe(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${role}') then create role ${role} nologin; end if; end $$;`);
    }
    name = `tessera_offres_${randomBytes(5).toString('hex')}`;
    await admin!.unsafe(`create database ${name}`);
    const u = new URL(ADMIN_URL!); u.pathname = `/${name}`;
    url = u.toString();
    db = connect(8);
    await db.sql.unsafe(AUTH_STUB).simple();
    await migrate(db.sql, loadMigrations(MIGRATIONS));
  });
  afterAll(async () => {
    await db?.close();
    await admin!.unsafe(`drop database if exists ${name} with (force)`).catch(() => {});
    await admin!.end();
  });

  describe('migration 0004', () => {
    it('tables privées : RLS activée, aucun droit pour les rôles du navigateur', async () => {
      for (const table of ['plan_assignments', 'usage_counters', 'usage_totals']) {
        const [t] = await db.sql<{ rls: boolean; anon_select: boolean; anon_update: boolean; auth_select: boolean; auth_insert: boolean; auth_update: boolean; auth_delete: boolean }[]>`
          select (select relrowsecurity from pg_class where oid = ${`tessera.${table}`}::regclass) as rls,
                 has_table_privilege('anon', ${`tessera.${table}`}, 'SELECT') as anon_select,
                 has_table_privilege('anon', ${`tessera.${table}`}, 'UPDATE') as anon_update,
                 has_table_privilege('authenticated', ${`tessera.${table}`}, 'SELECT') as auth_select,
                 has_table_privilege('authenticated', ${`tessera.${table}`}, 'INSERT') as auth_insert,
                 has_table_privilege('authenticated', ${`tessera.${table}`}, 'UPDATE') as auth_update,
                 has_table_privilege('authenticated', ${`tessera.${table}`}, 'DELETE') as auth_delete`;
        expect(t, table).toEqual({ rls: true, anon_select: false, anon_update: false, auth_select: false, auth_insert: false, auth_update: false, auth_delete: false });
      }
      const [{ usage }] = await db.sql<{ usage: boolean }[]>`select has_schema_privilege('authenticated', 'tessera', 'USAGE') as usage`;
      expect(usage).toBe(false);
    });

    it('appliquée une seule fois ; rejouée sans effet', async () => {
      const again = await migrate(db.sql, loadMigrations(MIGRATIONS));
      expect(again.applied).toEqual([]);
      const rows = await db.sql<{ version: string }[]>`select version from tessera.schema_migrations order by version`;
      expect(rows.map(r => r.version)).toContain('0004');
    });

    it('contraintes : format de l\'offre, de la période et de la fonction, usage jamais négatif, compte existant', async () => {
      const a = await addUser();
      await expect(db.sql`insert into tessera.plan_assignments (user_id, plan, assigned_by) values (${a}, 'Pro Max!', 'test')`).rejects.toThrow();
      await expect(db.sql`insert into tessera.plan_assignments (user_id, plan, assigned_by) values (${a}, 'pro', '')`).rejects.toThrow();
      await expect(db.sql`insert into tessera.plan_assignments (user_id, plan, assigned_by) values (${randomUUID()}, 'pro', 'test')`).rejects.toThrow();
      await expect(db.sql`insert into tessera.usage_counters (user_id, feature, period, used) values (${a}, 'ai.requests', 'hier', 1)`).rejects.toThrow();
      await expect(db.sql`insert into tessera.usage_counters (user_id, feature, period, used) values (${a}, 'ai.requests', ${DAY}, -1)`).rejects.toThrow();
      await expect(db.sql`insert into tessera.usage_counters (user_id, feature, period, used) values (${a}, 'AI Requests', ${DAY}, 1)`).rejects.toThrow();
      await expect(db.sql`insert into tessera.usage_counters (user_id, feature, period, used) values (${randomUUID()}, 'ai.requests', ${DAY}, 1)`).rejects.toThrow();
    });

    it('compte supprimé : attribution et compteurs supprimés avec lui', async () => {
      const a = await addUser();
      await adminSetPlan(db.sql, a, 'pro', { by: 'test', now: NOW });
      await postgresUsageStore(db.sql).reserve(input(a, 20, 200));
      await db.sql`delete from auth.users where id = ${a}`;
      const [{ n }] = await db.sql<{ n: number }[]>`select (select count(*) from tessera.plan_assignments where user_id = ${a})::int + (select count(*) from tessera.usage_counters where user_id = ${a})::int as n`;
      expect(n).toBe(0);
    });
  });

  describe('réservation atomique', () => {
    it('60 réservations simultanées sur 8 connexions pour une limite de 20 : exactement 20 acceptées', async () => {
      const a = await addUser();
      const store = postgresUsageStore(db.sql);
      const results = await Promise.all(Array.from({ length: 60 }, () => store.reserve(input(a, 20, 200, 1000, 'D:2026-06-01'))));
      expect(results.filter(r => r.ok)).toHaveLength(20);
      expect(results.filter(r => !r.ok).every(r => 'scope' in r && r.scope === 'user' && r.period === 'D:2026-06-01')).toBe(true);
      expect(await used(a, 'D:2026-06-01')).toBe(20);
      // Tout ou rien : les refus n'ont touché ni le mois ni le total
      expect(await used(a, MONTH)).toBe(20);
      expect(await total('D:2026-06-01')).toBe(20);
    });

    it('deux serveurs (deux pools) sur le même compte : la limite tient', async () => {
      const a = await addUser();
      const other = connect(4);
      try {
        const stores = [postgresUsageStore(db.sql), postgresUsageStore(other.sql)];
        const results = await Promise.all(Array.from({ length: 40 }, (_, i) => stores[i % 2].reserve(input(a, 5, 200, undefined, 'D:2026-06-02'))));
        expect(results.filter(r => r.ok)).toHaveLength(5);
        expect(await used(a, 'D:2026-06-02')).toBe(5);
      } finally { await other.close(); }
    });

    it('plafond global sous concurrence : 30 comptes, plafond de 12, exactement 12 appels acceptés', async () => {
      const users = await Promise.all(Array.from({ length: 30 }, () => addUser()));
      const store = postgresUsageStore(db.sql);
      const results = await Promise.all(users.map(u => store.reserve(input(u, 20, 200, 12, 'D:2026-06-03'))));
      expect(results.filter(r => r.ok)).toHaveLength(12);
      expect(results.filter(r => !r.ok).every(r => 'scope' in r && r.scope === 'global')).toBe(true);
      expect(await total('D:2026-06-03')).toBe(12);
      // Un refus global n'entame pas le quota du compte
      const counted = await Promise.all(users.map(u => used(u, 'D:2026-06-03')));
      expect(counted.reduce((a, b) => a + b, 0)).toBe(12);
    });

    it('limite mensuelle atteinte : le compteur du jour n\'est pas augmenté', async () => {
      const a = await addUser();
      const store = postgresUsageStore(db.sql);
      for (let i = 0; i < 3; i++) expect((await store.reserve(input(a, 20, 3, undefined, 'D:2026-06-04'))).ok).toBe(true);
      expect(await store.reserve(input(a, 20, 3, undefined, 'D:2026-06-05'))).toEqual({ ok: false, scope: 'user', period: MONTH });
      expect(await used(a, 'D:2026-06-05')).toBe(0);
    });

    it('limite nulle : refus sans écriture ; sans limite : compté sans plafond', async () => {
      const a = await addUser();
      const store = postgresUsageStore(db.sql);
      expect(await store.reserve(input(a, 0, 0, 100, 'D:2026-06-06'))).toMatchObject({ ok: false, scope: 'user' });
      expect(await store.reserve(input(a, 20, 200, 0, 'D:2026-06-06'))).toMatchObject({ ok: false, scope: 'global' });
      expect(await used(a, 'D:2026-06-06')).toBe(0);
      for (let i = 0; i < 50; i++) await store.reserve(input(a, null, null, undefined, 'D:2026-06-06'));
      expect(await used(a, 'D:2026-06-06')).toBe(50);
      expect(await total('D:2026-06-06')).toBe(0);
    });

    it('appel rendu : compteurs diminués d\'une unité, jamais sous zéro', async () => {
      const a = await addUser();
      const store = postgresUsageStore(db.sql);
      const i = input(a, 2, 200, 100, 'D:2026-06-07');
      await store.reserve(i); await store.reserve(i);
      expect((await store.reserve(i)).ok).toBe(false);
      await store.release(i);
      expect(await used(a, 'D:2026-06-07')).toBe(1);
      expect(await total('D:2026-06-07')).toBe(1);
      expect((await store.reserve(i)).ok).toBe(true);
      for (let n = 0; n < 5; n++) await store.release(i);
      expect(await used(a, 'D:2026-06-07')).toBe(0);
      expect(await total('D:2026-06-07')).toBe(0);
    });
  });

  describe('persistance, remise à zéro, isolation', () => {
    it('redémarrage du serveur (nouveau pool, nouveau service) : le quota épuisé le reste', async () => {
      const a = await addUser();
      await adminSetPlan(db.sql, a, 'pro', { by: 'test', now: NOW });
      const dataDir = createFixtureData();
      let clock = NOW;
      const first = createEntitlementService({ store: postgresUsageStore(db.sql), dataDir, now: () => clock, log: () => {} });
      const subject = { userId: a, owner: false };
      const rights = await first.resolve(subject);
      expect(rights.plan).toBe('pro');
      for (let i = 0; i < 20; i++) expect((await first.reserveAi(subject, rights)).ok).toBe(true);
      expect((await first.reserveAi(subject, rights)).ok).toBe(false);

      const restarted = connect(2);
      try {
        const second = createEntitlementService({ store: postgresUsageStore(restarted.sql), dataDir, now: () => clock, log: () => {} });
        const again = await second.reserveAi(subject, await second.resolve(subject));
        expect(again).toMatchObject({ ok: false, code: 'quota_exhausted', period: 'day' });
        expect((await second.summary(subject, rights)).quotas?.map(q => [q.period, q.used, q.remaining])).toEqual([['day', 20, 0], ['month', 20, 180]]);
        // Lendemain (heure de Paris) : nouvelle période, le compteur du mois continue
        clock = Date.UTC(2026, 11, 3, 23, 0, 1);
        expect((await second.reserveAi(subject, rights)).ok).toBe(true);
        expect((await second.summary(subject, rights)).quotas?.map(q => [q.period, q.used])).toEqual([['day', 1], ['month', 21]]);
        expect(periodsAt(clock).day.key).toBe('D:2026-12-04');
        // L'historique de la veille reste en base
        expect(await used(a, DAY)).toBe(20);
      } finally { await restarted.close(); }
    });

    it('appel non abouti rendu par le service ; appel abouti gardé', async () => {
      const a = await addUser();
      await adminSetPlan(db.sql, a, 'pro', { by: 'test', now: NOW });
      const at = Date.UTC(2026, 6, 14, 10);
      const service = createEntitlementService({ store: postgresUsageStore(db.sql), dataDir: createFixtureData(), now: () => at, log: () => {} });
      const subject = { userId: a, owner: false };
      const rights = await service.resolve(subject);
      const failed = await service.reserveAi(subject, rights);
      if (!failed.ok) throw new Error('réservation attendue');
      await failed.settle(false);
      expect(await used(a, 'D:2026-07-14')).toBe(0);
      const done = await service.reserveAi(subject, rights);
      if (!done.ok) throw new Error('réservation attendue');
      await done.settle(true);
      expect(await used(a, 'D:2026-07-14')).toBe(1);
    });

    it('le compte A ne consomme pas le quota du compte B, et ne lit pas son usage', async () => {
      const a = await addUser(); const b = await addUser();
      const store = postgresUsageStore(db.sql);
      for (let i = 0; i < 4; i++) await store.reserve(input(a, 4, 200, undefined, 'D:2026-06-08'));
      expect((await store.reserve(input(a, 4, 200, undefined, 'D:2026-06-08'))).ok).toBe(false);
      expect((await store.reserve(input(b, 4, 200, undefined, 'D:2026-06-08'))).ok).toBe(true);
      expect(await store.usage(a, 'ai.requests', ['D:2026-06-08'])).toEqual({ 'D:2026-06-08': 4 });
      expect(await store.usage(b, 'ai.requests', ['D:2026-06-08'])).toEqual({ 'D:2026-06-08': 1 });
      expect(await store.usage(randomUUID(), 'ai.requests', ['D:2026-06-08'])).toEqual({});
    });

    it('propriétaire : droits complets sans lecture des offres, même avec une attribution Free expirée', async () => {
      const o = await addUser();
      await adminGrantOwner(db.sql, o, 'test');
      await adminSetPlan(db.sql, o, 'free', { by: 'test', until: '2026-12-04', now: NOW });
      const service = createEntitlementService({ store: postgresUsageStore(db.sql), dataDir: createFixtureData(), now: () => NOW + 30 * 86_400_000, log: () => {} });
      const rights = await service.resolve({ userId: o, owner: true });
      expect(rights.plan).toBe('owner');
      expect(Object.values(rights.features).every(Boolean)).toBe(true);
      expect((await adminPlanOf(db.sql, o, NOW)).effective).toBe('owner');
      await db.sql`delete from tessera.owners where user_id = ${o}`;
    });
  });

  describe('attribution d\'une offre (outil d\'administration)', () => {
    it('attribue, remplace, retire ; l\'offre effective suit l\'échéance', async () => {
      const a = await addUser();
      const store = postgresUsageStore(db.sql);
      expect(await store.assignment(a)).toBeNull();
      expect((await adminPlanOf(db.sql, a, NOW)).effective).toBe('free');
      const pro = await adminSetPlan(db.sql, a, 'pro', { by: 'Opérateur Fictif', until: '2026-12-31', note: 'essai', now: NOW });
      expect(pro).toMatchObject({ effective: 'pro', label: 'Pro', assigned: { plan: 'pro', source: 'manual', validUntil: '2026-12-31T23:59:59.999Z', assignedBy: 'Opérateur Fictif' } });
      expect(await store.assignment(a)).toEqual({ plan: 'pro', validUntil: Date.UTC(2026, 11, 31, 23, 59, 59, 999) });
      expect((await adminPlanOf(db.sql, a, Date.UTC(2027, 0, 1))).effective).toBe('free');
      expect((await adminSetPlan(db.sql, a, 'free', { by: 'test', now: NOW })).assigned).toMatchObject({ plan: 'free', validUntil: null });
      expect(await adminClearPlan(db.sql, a)).toBe(true);
      expect(await adminClearPlan(db.sql, a)).toBe(false);
      expect(await store.assignment(a)).toBeNull();
    });

    it('refus : offre inconnue, « owner » comme offre, uuid invalide, compte inconnu, échéance passée, auteur absent', async () => {
      const a = await addUser();
      await expect(adminSetPlan(db.sql, a, 'platinum', { by: 'test' })).rejects.toThrow(AdminError);
      await expect(adminSetPlan(db.sql, a, 'owner', { by: 'test' })).rejects.toThrow(/Offre inconnue/);
      await expect(adminSetPlan(db.sql, 'scout@exemple.invalid', 'pro', { by: 'test' })).rejects.toThrow(/uuid/);
      await expect(adminSetPlan(db.sql, randomUUID(), 'pro', { by: 'test' })).rejects.toThrow(/introuvable/);
      await expect(adminSetPlan(db.sql, a, 'pro', { by: 'test', until: '2026-12-02', now: NOW })).rejects.toThrow(/passée/);
      await expect(adminSetPlan(db.sql, a, 'pro', { by: 'test', until: 'demain', now: NOW })).rejects.toThrow(/illisible/);
      await expect(adminSetPlan(db.sql, a, 'pro', { by: '   ' })).rejects.toThrow(/Auteur/);
      expect(await postgresUsageStore(db.sql).assignment(a)).toBeNull();
    });

    it('une offre ne donne ni accès à un compte en attente, ni le rôle de propriétaire', async () => {
      const a = await addUser('pending');
      await adminSetPlan(db.sql, a, 'pro', { by: 'test', now: NOW });
      const [row] = await db.sql<{ account_status: string; owner: boolean }[]>`
        select p.account_status, exists (select 1 from tessera.owners o where o.user_id = p.user_id) as owner from tessera.profiles p where p.user_id = ${a}`;
      expect(row).toEqual({ account_status: 'pending', owner: false });
    });

    it('ligne de commande : plan, show, plan-clear ; codes de sortie', async () => {
      const a = await addUser();
      const out: string[] = [];
      const log = (m: string) => { out.push(m); };
      expect(await runAdmin(db.sql, ['plan', a, 'pro', '--by', 'Opérateur Fictif', '--until', '2099-01-31'], log)).toBe(0);
      expect(out.at(-1)).toMatch(/Offre attribuée : offre Pro \(attribuée : pro, source manual, jusqu'au 2099-01-31, par Opérateur Fictif\)/);
      expect(await runAdmin(db.sql, ['show', a], log)).toBe(0);
      expect(out.at(-1)).toMatch(/offre Pro .*analyses IA : 0 aujourd'hui, 0 ce mois-ci/);
      expect(await runAdmin(db.sql, ['plan', a, 'pro'], log)).toBe(2);
      expect(await runAdmin(db.sql, ['plan', a, '--by', 'test'], log)).toBe(2);
      expect(await runAdmin(db.sql, ['plan', a, 'club', '--by', 'test'], log)).toBe(1);
      expect(out.at(-1)).toMatch(/Refusé : Offre inconnue/);
      expect(await runAdmin(db.sql, ['plan-clear', a], log)).toBe(0);
      expect(await runAdmin(db.sql, ['show', a], log)).toBe(0);
      expect(out.at(-1)).toMatch(/offre Free \(par défaut, aucune attribution\)/);
    });
  });
});
