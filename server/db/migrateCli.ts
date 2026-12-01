/**
 * Tessera - lancement des migrations (phase de release Heroku : `release: node dist-server/migrate.js`)
 *
 * Heroku exécute cette commande avant de mettre en service une nouvelle version : un échec annule la mise
 * en service et l'ancienne version continue de tourner. Comportement :
 * - TESSERA_SKIP_MIGRATIONS=1 : rien n'est fait (secours explicite, par exemple base indisponible pendant
 *   le déploiement d'un correctif qui n'en dépend pas) ;
 * - DATABASE_URL absente : rien à migrer, succès (Phase 2 : production sans base SaaS tant qu'elle n'est pas créée) ;
 * - base mal configurée ou migration en échec : code 1 (déploiement refusé), message sans valeur sensible.
 * En local : `npm run db:migrate` (même code, lancé depuis les sources).
 */

import path from 'node:path';
import { ConfigError, loadSaasConfig } from '../config';
import { createDatabase, describeDbError } from './client';
import { MigrationError, loadMigrations, migrate } from './migrations';

export async function runMigrations(env: Record<string, string | undefined>, log: (m: string) => void = m => console.log(m)): Promise<number> {
  if (/^(1|true|yes)$/i.test(env.TESSERA_SKIP_MIGRATIONS ?? '')) {
    log('Migrations ignorées (TESSERA_SKIP_MIGRATIONS).');
    return 0;
  }
  let config;
  try {
    config = loadSaasConfig(env);
  } catch (error) {
    log(`Migrations impossibles : ${error instanceof ConfigError ? error.message : 'configuration illisible'}`);
    return 1;
  }
  if (config.database.status === 'disabled') {
    log('Aucune base SaaS configurée (DATABASE_URL absente) : aucune migration à appliquer.');
    return 0;
  }
  if (config.database.status === 'misconfigured') {
    log(`Migrations impossibles : ${config.database.problem}`);
    return 1;
  }
  const dir = path.resolve(env.TESSERA_MIGRATIONS_DIR || 'db/migrations');
  let migrations;
  try {
    migrations = loadMigrations(dir);
  } catch (error) {
    log(`Migrations illisibles : ${error instanceof Error ? error.message : 'erreur inconnue'}`);
    return 1;
  }
  const db = createDatabase(config.database.config);
  try {
    const result = await migrate(db.sql, migrations, log);
    log(`Migrations : ${result.applied.length} appliquée(s), ${result.alreadyApplied} déjà en place (environnement ${config.environment}).`);
    return 0;
  } catch (error) {
    log(`Migrations en échec : ${error instanceof MigrationError ? error.message : describeDbError(error)}`);
    return 1;
  } finally {
    await db.close().catch(() => {});
  }
}

// Exécution directe (build SSR : dist-server/migrate.js, ou npm run db:migrate)
const invokedDirectly = (() => {
  try { return !!process.argv[1] && /migrate(Cli)?\.(js|ts|mjs)$/.test(process.argv[1]); } catch { return false; }
})();
if (invokedDirectly) {
  void runMigrations(process.env).then(code => process.exit(code));
}
