/**
 * Tests sur un vrai Postgres (jamais la production) : TESSERA_TEST_DATABASE_URL désigne un serveur de test
 * sur lequel ce fichier crée puis supprime ses propres bases. Sans cette variable, les tests sont ignorés,
 * sauf si TESSERA_REQUIRE_DB_TESTS=1 (CI) : l'absence de base est alors une erreur.
 */

import { randomBytes } from 'node:crypto';
import path from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, DatabaseError, describeDbError } from './client';
import { MigrationError, checksumOf, loadMigrations, migrate, type Migration } from './migrations';
import { runMigrations } from './migrateCli';
import type { DatabaseConfig } from '../config';

const ADMIN_URL = process.env.TESSERA_TEST_DATABASE_URL;
const REQUIRED = /^(1|true)$/i.test(process.env.TESSERA_REQUIRE_DB_TESTS ?? '');
if (!ADMIN_URL && REQUIRED) throw new Error('TESSERA_REQUIRE_DB_TESTS=1 mais TESSERA_TEST_DATABASE_URL est absente : tests de base impossibles.');

const REPO_MIGRATIONS = path.resolve(__dirname, '../../db/migrations');
const silent = () => {};

/** URL d'une base du même serveur */
const urlFor = (db: string) => { const u = new URL(ADMIN_URL!); u.pathname = `/${db}`; return u.toString(); };
const configFor = (url: string): DatabaseConfig => ({ url, poolMax: 3, ssl: 'disable', prepare: true, connectTimeoutSeconds: 5, statementTimeoutMs: 10_000 });

describe.skipIf(!ADMIN_URL)('base SaaS sur un vrai Postgres', () => {
  const admin = ADMIN_URL ? postgres(ADMIN_URL, { max: 1, onnotice: silent }) : null;
  const created: string[] = [];

  /** Base vide, propre au test, supprimée à la fin du fichier */
  async function freshDatabase(): Promise<string> {
    const name = `tessera_test_${randomBytes(5).toString('hex')}`;
    await admin!.unsafe(`create database ${name}`);
    created.push(name);
    return urlFor(name);
  }

  beforeAll(async () => {
    // Rôles du navigateur de Supabase, recréés ici pour vérifier qu'ils n'obtiennent aucun droit
    for (const role of ['anon', 'authenticated']) {
      await admin!.unsafe(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${role}') then create role ${role} nologin; end if; end $$;`);
    }
  });

  afterAll(async () => {
    for (const name of created) await admin!.unsafe(`drop database if exists ${name} with (force)`).catch(() => {});
    await admin!.end();
  });

  describe('client', () => {
    it('ping puis fermeture propre ; requête paramétrée', async () => {
      const db = createDatabase(configFor(await freshDatabase()));
      await db.ping();
      const [row] = await db.sql<{ n: number }[]>`select ${41}::int + 1 as n`;
      expect(row.n).toBe(42);
      await db.close();
      await expect(db.sql`select 1`).rejects.toThrow();
    });

    it('base injoignable : DatabaseError avec un code, jamais l\'URL ni le mot de passe', async () => {
      const db = createDatabase({ ...configFor('postgres://tessera:mot-de-passe-fictif@127.0.0.1:1/absente'), connectTimeoutSeconds: 2 });
      const error = await db.ping(3000).catch(e => e);
      expect(error).toBeInstanceOf(DatabaseError);
      expect(error.code).toMatch(/ECONNREFUSED|TIMEOUT|CONNECT/);
      expect(`${error.message} ${describeDbError(error)}`).not.toMatch(/mot-de-passe-fictif|127\.0\.0\.1/);
      await db.close();
    });

    it('base inexistante : code SQLSTATE 3D000 décrit sans détail', async () => {
      const db = createDatabase(configFor(urlFor('tessera_base_inexistante')));
      const error = await db.ping().catch(e => e);
      expect(error.code).toBe('3D000');
      expect(describeDbError(error)).toBe('base inexistante (3D000)');
      await db.close();
    });
  });

  describe('migrations', () => {
    it('depuis une base vide, puis relancées : appliquées une fois, historique tenu, rôles du navigateur sans droit', async () => {
      const db = createDatabase(configFor(await freshDatabase()));
      const migrations = loadMigrations(REPO_MIGRATIONS);
      const first = await migrate(db.sql, migrations, silent);
      expect(first.applied).toEqual(migrations.map(m => m.version));
      const second = await migrate(db.sql, migrations, silent);
      expect(second).toEqual({ applied: [], alreadyApplied: migrations.length, unknownInDatabase: [] });

      const rows = await db.sql<{ version: string; checksum: string }[]>`select version, checksum from tessera.schema_migrations order by version`;
      expect(rows.map(r => r.version)).toEqual(migrations.map(m => m.version));
      expect(rows.map(r => r.checksum)).toEqual(migrations.map(m => m.checksum));

      const [privileges] = await db.sql<{ anon_usage: boolean; auth_usage: boolean; anon_select: boolean; auth_create: boolean }[]>`
        select has_schema_privilege('anon', 'tessera', 'USAGE') as anon_usage,
               has_schema_privilege('authenticated', 'tessera', 'USAGE') as auth_usage,
               has_table_privilege('anon', 'tessera.schema_migrations', 'SELECT') as anon_select,
               has_schema_privilege('authenticated', 'tessera', 'CREATE') as auth_create`;
      expect(privileges).toEqual({ anon_usage: false, auth_usage: false, anon_select: false, auth_create: false });
      await db.close();
    });

    it('lancements simultanés : chaque migration appliquée une seule fois (verrou)', async () => {
      const url = await freshDatabase();
      const a = createDatabase(configFor(url));
      const b = createDatabase(configFor(url));
      const migrations = loadMigrations(REPO_MIGRATIONS);
      const [ra, rb] = await Promise.all([migrate(a.sql, migrations, silent), migrate(b.sql, migrations, silent)]);
      expect([...ra.applied, ...rb.applied].sort()).toEqual(migrations.map(m => m.version));
      const [{ n }] = await a.sql<{ n: number }[]>`select count(*)::int as n from tessera.schema_migrations`;
      expect(n).toBe(migrations.length);
      await Promise.all([a.close(), b.close()]);
    });

    it('migration déjà appliquée puis modifiée : arrêt, rien n\'est réappliqué', async () => {
      const db = createDatabase(configFor(await freshDatabase()));
      const base = loadMigrations(REPO_MIGRATIONS);
      await migrate(db.sql, base, silent);
      const tampered: Migration[] = base.map((m, i) => (i === 0 ? { ...m, sql: `${m.sql}\n-- modifiée`, checksum: checksumOf(`${m.sql}\n-- modifiée`) } : m));
      await expect(migrate(db.sql, tampered, silent)).rejects.toThrow(MigrationError);
      await db.close();
    });

    it('migration en échec : transaction annulée, historique inchangé, les suivantes ne passent pas', async () => {
      const db = createDatabase(configFor(await freshDatabase()));
      const base = loadMigrations(REPO_MIGRATIONS);
      const next = String(base.length + 1).padStart(4, '0');
      const broken: Migration = { version: next, name: 'en_echec', sql: 'create table tessera.essai (id int); select * from table_absente;', checksum: checksumOf('x') };
      await expect(migrate(db.sql, [...base, broken], silent)).rejects.toThrow();
      const [{ exists }] = await db.sql<{ exists: boolean }[]>`select to_regclass('tessera.essai') is not null as exists`;
      expect(exists).toBe(false);
      const versions = (await db.sql<{ version: string }[]>`select version from tessera.schema_migrations`).map(r => r.version);
      expect(versions).toEqual(base.map(m => m.version));
      await db.close();
    });

    it('base plus récente que le code (retour arrière) : signalée, sans erreur', async () => {
      const db = createDatabase(configFor(await freshDatabase()));
      const base = loadMigrations(REPO_MIGRATIONS);
      await migrate(db.sql, base, silent);
      await db.sql`insert into tessera.schema_migrations (version, name, checksum) values ('9999', 'future', 'x')`;
      const logs: string[] = [];
      const result = await migrate(db.sql, base, m => logs.push(m));
      expect(result.unknownInDatabase).toEqual(['9999']);
      expect(logs.join(' ')).toMatch(/plus récente que le code/);
      await db.close();
    });
  });

  describe('lanceur (phase de release)', () => {
    const run = async (env: Record<string, string>) => {
      const logs: string[] = [];
      const code = await runMigrations({ TESSERA_MIGRATIONS_DIR: REPO_MIGRATIONS, ...env }, m => logs.push(m));
      return { code, log: logs.join('\n') };
    };

    it('applique puis ne refait rien', async () => {
      const url = await freshDatabase();
      expect(await run({ DATABASE_URL: url })).toMatchObject({ code: 0 });
      const again = await run({ DATABASE_URL: url });
      expect(again.code).toBe(0);
      expect(again.log).toMatch(/0 appliquée\(s\)/);
    });

    it('sans base : succès sans rien faire ; secours explicite : ignoré', async () => {
      expect(await run({})).toMatchObject({ code: 0 });
      expect((await run({ TESSERA_SKIP_MIGRATIONS: '1', DATABASE_URL: 'postgres://u:p@127.0.0.1:1/x' })).code).toBe(0);
    });

    it('base mal configurée ou injoignable : échec (déploiement refusé), message sans secret', async () => {
      const bad = await run({ NODE_ENV: 'production', DATABASE_URL: 'postgres://u:secret-fictif@db.exemple.invalid/x?sslmode=disable' });
      expect(bad.code).toBe(1);
      expect(bad.log).not.toContain('secret-fictif');
      const down = await run({ DATABASE_URL: 'postgres://u:secret-fictif@127.0.0.1:1/x' });
      expect(down.code).toBe(1);
      expect(down.log).toMatch(/Migrations en échec : base injoignable/);
      expect(down.log).not.toContain('secret-fictif');
    });
  });
});
