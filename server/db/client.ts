/**
 * Tessera - accès à la base Postgres (Supabase), serveur uniquement
 *
 * Seul point d'entrée vers la base : le navigateur ne reçoit jamais d'identifiant de base et ne parle
 * jamais à Supabase directement. Client `postgres` (postgres.js), sans ORM :
 * - pool borné (DATABASE_POOL_MAX), connexions ouvertes à la première requête (aucune au démarrage) ;
 * - TLS réglé explicitement (require, ou verify-full avec DATABASE_CA_CERT) ;
 * - délais explicites : connexion 10 s, requête 15 s (statement_timeout), connexion inactive fermée à 30 s ;
 * - erreurs décrites par leur code seulement (jamais l'URL, l'hôte ni le mot de passe) ;
 * - fermeture propre (SIGTERM d'Heroku).
 */

import postgres from 'postgres';
import type { DatabaseConfig } from '../config';

export type Sql = postgres.Sql<Record<string, never>>;

export interface Database {
  /** Requêtes SQL paramétrées (gabarits postgres.js) */
  readonly sql: Sql;
  /** Vérification légère (`select 1`) bornée dans le temps ; lève une DatabaseError sinon */
  ping(timeoutMs?: number): Promise<void>;
  /** Ferme le pool (requêtes en cours terminées, au plus `timeoutSeconds`) */
  close(timeoutSeconds?: number): Promise<void>;
}

/** Erreur de base sans détail sensible : un code (SQLSTATE Postgres ou code système) et un message générique */
export class DatabaseError extends Error {
  constructor(public readonly code: string, message: string) { super(message); this.name = 'DatabaseError'; }
}

/** Code d'une erreur de base (SQLSTATE, ECONNREFUSED, ETIMEDOUT…) ; jamais le message brut, qui peut citer l'hôte */
export function dbErrorCode(error: unknown): string {
  if (error instanceof DatabaseError) return error.code;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{2,40}$/i.test(code) ? code : 'INCONNU';
}

/** Description d'une erreur de base, sûre pour les journaux et le suivi des erreurs */
export function describeDbError(error: unknown): string {
  const code = dbErrorCode(error);
  if (code === 'TIMEOUT' || code === 'CONNECT_TIMEOUT' || code === 'ETIMEDOUT') return `base injoignable dans le délai (${code})`;
  if (/^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|EHOSTUNREACH|ENETUNREACH|CONNECTION_.+)$/.test(code)) return `base injoignable (${code})`;
  if (code === '28P01' || code === '28000') return `authentification refusée par la base (${code})`;
  if (code === '3D000') return `base inexistante (${code})`;
  return `erreur de base (${code})`;
}

export interface CreateDatabaseOptions {
  /** Remplace le client (tests) */
  client?: Sql;
}

export function createDatabase(config: DatabaseConfig, options: CreateDatabaseOptions = {}): Database {
  const ssl = config.ssl === 'disable' ? false
    : config.ssl === 'require' ? 'require'
    : { rejectUnauthorized: true, ...(config.caCert ? { ca: config.caCert } : {}) };
  const sql: Sql = options.client ?? postgres(config.url, {
    max: config.poolMax,
    ssl,
    prepare: config.prepare,
    connect_timeout: config.connectTimeoutSeconds,
    idle_timeout: 30,
    max_lifetime: 30 * 60,
    connection: { application_name: 'tessera', statement_timeout: config.statementTimeoutMs },
    // Avis du serveur (NOTICE) : jamais dans les journaux
    onnotice: () => {},
  }) as Sql;

  return {
    sql,
    async ping(timeoutMs = 3000) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new DatabaseError('TIMEOUT', 'délai dépassé')), timeoutMs); });
      try {
        await Promise.race([sql`select 1 as ok`, timeout]);
      } catch (error) {
        throw error instanceof DatabaseError ? error : new DatabaseError(dbErrorCode(error), describeDbError(error));
      } finally {
        clearTimeout(timer);
      }
    },
    async close(timeoutSeconds = 5) {
      await sql.end({ timeout: timeoutSeconds });
    },
  };
}
