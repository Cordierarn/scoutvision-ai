import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DESTRUCTIVE_APPROVAL, MigrationError, checksumOf, destructiveStatements, loadMigrations } from './migrations';

const REPO_MIGRATIONS = path.resolve(__dirname, '../../db/migrations');

describe('migrations du dépôt (db/migrations)', () => {
  it('se chargent : noms valides, numérotation continue depuis 0001, aucune instruction destructive', () => {
    const migrations = loadMigrations(REPO_MIGRATIONS);
    expect(migrations.length).toBeGreaterThan(0);
    expect(migrations[0].version).toBe('0001');
    migrations.forEach(m => expect(destructiveStatements(m.sql)).toEqual([]));
  });

  it('0001 : schéma privé, fermé aux rôles du navigateur, sans table métier', () => {
    const [m] = loadMigrations(REPO_MIGRATIONS);
    expect(m.sql).toMatch(/create schema if not exists tessera/);
    expect(m.sql).toMatch(/'anon', 'authenticated'/);
    expect(m.sql).not.toMatch(/create table/i);
  });
});

describe('analyse des instructions destructives', () => {
  it.each([
    ['drop table tessera.watchlist;', 'DROP'],
    ['DROP SCHEMA tessera CASCADE;', 'DROP'],
    ['alter table tessera.t drop column notes;', 'ALTER TABLE … DROP'],
    ['truncate tessera.usage_event;', 'TRUNCATE'],
    ['delete from tessera.usage_event where true;', 'DELETE FROM'],
    ['alter table tessera.t alter column n type bigint;', 'changement de type de colonne'],
    ['do $$ begin execute \'drop table tessera.t\'; end $$;', 'DROP'],
  ])('%s : refusée', (sql, label) => {
    expect(destructiveStatements(sql)).toContain(label);
  });

  it('commentaires, chaînes et instructions additives : acceptés', () => {
    expect(destructiveStatements("-- on ne fait jamais drop table ici\ncreate table if not exists tessera.t (id uuid primary key);")).toEqual([]);
    expect(destructiveStatements("comment on schema tessera is 'pas de drop table ni de delete from';")).toEqual([]);
    expect(destructiveStatements('alter table tessera.t add column if not exists note text;')).toEqual([]);
    expect(destructiveStatements('revoke all on schema tessera from public;')).toEqual([]);
  });

  it('approbation explicite (ligne dédiée) : acceptée', () => {
    expect(destructiveStatements(`${DESTRUCTIVE_APPROVAL}\ndrop index tessera.idx_obsolete;`)).toEqual([]);
  });
});

describe('chargement d\'un dossier de migrations', () => {
  let dir: string | undefined;
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined; });
  const folder = (files: Record<string, string>) => {
    dir = mkdtempSync(path.join(tmpdir(), 'tessera-migrations-'));
    Object.entries(files).forEach(([f, sql]) => writeFileSync(path.join(dir!, f), sql));
    return dir;
  };

  it('ordre des numéros, empreinte du contenu', () => {
    const m = loadMigrations(folder({ '0002_b.sql': 'select 2;', '0001_a.sql': 'select 1;' }));
    expect(m.map(x => `${x.version}_${x.name}`)).toEqual(['0001_a', '0002_b']);
    expect(m[0].checksum).toBe(checksumOf('select 1;'));
  });

  it.each([
    [{ '0001_a.sql': 'select 1;', '0003_c.sql': 'select 3;' }, /0002 attendue/],
    [{ '001_a.sql': 'select 1;' }, /Nom de migration invalide/],
    [{ '0001_Majuscule.sql': 'select 1;' }, /Nom de migration invalide/],
    [{ '0001_vide.sql': '  \n' }, /vide/],
    [{ '0001_a.sql': 'drop table tessera.t;' }, /destructive/],
  ])('dossier invalide refusé (%#)', (files, message) => {
    expect(() => loadMigrations(folder(files as Record<string, string>))).toThrow(MigrationError);
    expect(() => loadMigrations(folder(files as Record<string, string>))).toThrow(message);
  });
});
