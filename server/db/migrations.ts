/**
 * Tessera - migrations SQL de la base SaaS
 *
 * - Fichiers SQL versionnés dans db/migrations : `NNNN_nom_en_minuscules.sql`, numérotés sans trou.
 * - Appliqués dans l'ordre, chacun dans sa transaction, sous un verrou consultatif de transaction
 *   (pg_advisory_xact_lock : deux déploiements simultanés ne migrent jamais en même temps, y compris derrière
 *   le pooler Supabase). L'historique est tenu dans tessera.schema_migrations (version, nom, empreinte, date).
 * - Une migration déjà appliquée ne se modifie plus : empreinte différente = arrêt. On corrige en avant,
 *   par une nouvelle migration.
 * - Non destructives par défaut : DROP TABLE / COLUMN / SCHEMA…, TRUNCATE, DELETE sans revue explicite sont
 *   refusés. Une migration destructive porte la ligne `-- tessera:destructive-approuvee` (revue humaine) ;
 *   elle n'est jamais écrite pour annuler une migration en production.
 * - Une base plus récente que le code (version appliquée inconnue des fichiers, après un retour arrière
 *   du code) est signalée sans erreur : les migrations doivent rester compatibles avec la version précédente.
 */

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Sql } from './client';

export interface Migration {
  version: string;   // « 0001 »
  name: string;      // « tessera_schema_prive »
  sql: string;
  checksum: string;  // SHA-256 du contenu
}

export class MigrationError extends Error {
  constructor(message: string) { super(message); this.name = 'MigrationError'; }
}

const FILE_PATTERN = /^(\d{4})_([a-z0-9_]+)\.sql$/;
export const DESTRUCTIVE_APPROVAL = '-- tessera:destructive-approuvee';
/** Clé du verrou consultatif des migrations (constante, propre à Tessera) */
export const MIGRATION_LOCK_KEY = 7_340_202_602;

export const checksumOf = (sql: string) => createHash('sha256').update(sql, 'utf8').digest('hex');

/**
 * SQL prêt pour l'analyse des instructions destructives : commentaires retirés, chaînes littérales vidées,
 * sauf dans les blocs entre dollars (DO $$ … $$, corps de fonction) où une chaîne peut porter du SQL
 * dynamique (`execute 'drop table …'`) : son texte y est conservé.
 */
function stripCommentsAndStrings(sql: string): string {
  const blocks: string[] = [];
  const withoutComments = sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
  const masked = withoutComments.replace(/\$([A-Za-z_]*)\$([\s\S]*?)\$\1\$/g, (_m, _tag, inner: string) => {
    blocks.push(inner.replace(/'/g, ' '));
    return ` \u0000${blocks.length - 1}\u0000 `;
  });
  return masked
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/\u0000(\d+)\u0000/g, (_m, i: string) => blocks[Number(i)]);
}

const DESTRUCTIVE: [RegExp, string][] = [
  [/\bdrop\s+(table|schema|database|view|materialized\s+view|type|function|index|sequence|policy|trigger|extension|role|owned)\b/i, 'DROP'],
  [/\balter\s+table\b[^;]*\bdrop\b/i, 'ALTER TABLE … DROP'],
  [/\btruncate\b/i, 'TRUNCATE'],
  [/\bdelete\s+from\b/i, 'DELETE FROM'],
  [/\balter\s+table\b[^;]*\balter\s+column\b[^;]*\btype\b/i, 'changement de type de colonne'],
];

/** Instructions destructives présentes dans une migration (vide si elle est sûre ou explicitement approuvée) */
export function destructiveStatements(sql: string): string[] {
  if (sql.split('\n').some(line => line.trim() === DESTRUCTIVE_APPROVAL)) return [];
  const body = stripCommentsAndStrings(sql);
  return DESTRUCTIVE.filter(([re]) => re.test(body)).map(([, label]) => label);
}

/** Migrations du dossier, validées : noms, numérotation continue depuis 0001, contenu non vide et non destructif */
export function loadMigrations(dir: string): Migration[] {
  const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
  const migrations = files.map(file => {
    const m = FILE_PATTERN.exec(file);
    if (!m) throw new MigrationError(`Nom de migration invalide : ${file} (NNNN_nom.sql attendu).`);
    const sql = readFileSync(path.join(dir, file), 'utf8');
    if (!sql.trim()) throw new MigrationError(`Migration vide : ${file}.`);
    const destructive = destructiveStatements(sql);
    if (destructive.length) throw new MigrationError(`Migration ${file} destructive (${destructive.join(', ')}) sans la ligne « ${DESTRUCTIVE_APPROVAL} ».`);
    return { version: m[1], name: m[2], sql, checksum: checksumOf(sql) };
  });
  migrations.forEach((m, i) => {
    const expected = String(i + 1).padStart(4, '0');
    if (m.version !== expected) throw new MigrationError(`Numérotation des migrations : ${expected} attendue, ${m.version}_${m.name}.sql trouvée.`);
  });
  return migrations;
}

export interface MigrationResult {
  applied: string[];        // versions appliquées par cet appel
  alreadyApplied: number;
  unknownInDatabase: string[];  // versions présentes en base mais absentes du code (code plus ancien)
}

/** Création idempotente du schéma privé et de la table d'historique (toujours sous le verrou) */
const BOOTSTRAP = `
create schema if not exists tessera;
create table if not exists tessera.schema_migrations (
  version text primary key,
  name text not null,
  checksum text not null,
  applied_at timestamptz not null default now()
);`;

/**
 * Applique les migrations manquantes. Chaque migration : une transaction, verrou consultatif pris en tête,
 * délai d'attente des verrous borné (10 s, pour ne jamais bloquer le trafic longtemps), délai d'instruction 60 s.
 */
export async function migrate(sql: Sql, migrations: Migration[], log: (message: string) => void = () => {}): Promise<MigrationResult> {
  const result: MigrationResult = { applied: [], alreadyApplied: 0, unknownInDatabase: [] };
  const known = new Map(migrations.map(m => [m.version, m]));

  // Contrôle de l'historique : empreintes des migrations déjà appliquées
  const applied = await sql.begin(async tx => {
    await tx`select pg_advisory_xact_lock(${MIGRATION_LOCK_KEY})`;
    await tx.unsafe(BOOTSTRAP).simple();
    return tx<{ version: string; checksum: string }[]>`select version, checksum from tessera.schema_migrations order by version`;
  });
  for (const row of applied) {
    const m = known.get(row.version);
    if (!m) result.unknownInDatabase.push(row.version);
    else if (m.checksum !== row.checksum) throw new MigrationError(`La migration ${row.version}_${m.name} a été modifiée après son application : corriger par une nouvelle migration.`);
  }
  if (result.unknownInDatabase.length) log(`Base plus récente que le code : migration(s) ${result.unknownInDatabase.join(', ')} inconnue(s) ici (retour arrière du code ?).`);

  for (const m of migrations) {
    const done = await sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(${MIGRATION_LOCK_KEY})`;
      // Un autre processus a pu l'appliquer pendant l'attente du verrou
      const [row] = await tx<{ checksum: string }[]>`select checksum from tessera.schema_migrations where version = ${m.version}`;
      if (row) {
        if (row.checksum !== m.checksum) throw new MigrationError(`La migration ${m.version}_${m.name} a été modifiée après son application.`);
        return false;
      }
      await tx.unsafe("set local lock_timeout = '10s'; set local statement_timeout = '60s'").simple();
      await tx.unsafe(m.sql).simple();
      await tx`insert into tessera.schema_migrations (version, name, checksum) values (${m.version}, ${m.name}, ${m.checksum})`;
      return true;
    });
    if (done) {
      result.applied.push(m.version);
      log(`Migration appliquée : ${m.version}_${m.name}.`);
    } else result.alreadyApplied++;
  }
  return result;
}
