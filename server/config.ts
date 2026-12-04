/**
 * Tessera - configuration de l'infrastructure SaaS (serveur uniquement)
 *
 * Lit et valide, en un seul endroit, les variables des briques SaaS : environnement, version publiée,
 * base Postgres (Supabase), mode d'authentification (Supabase Auth) et suivi des erreurs (Sentry). Les
 * variables de l'authentification historique (comptes de l'environnement) restent lues par server/auth.ts.
 *
 * Règles :
 * - un message d'erreur nomme la variable, jamais sa valeur (une URL de base contient un mot de passe) ;
 * - Phase 2 : aucune fonction du produit ne dépend encore de la base. Une base absente ou mal configurée
 *   est signalée (journal, /readyz) mais n'empêche pas l'application football de démarrer, sauf si
 *   TESSERA_DATABASE_REQUIRED=1 (prévu pour les phases où des fonctions client en dépendront) ;
 * - suivi des erreurs facultatif : un DSN invalide le désactive avec un avertissement, sans arrêter le serveur.
 */

import { DATA_RIGHTS, isDataRight, type DataRight } from './entitlements/plans';

export type TesseraEnvironment = 'production' | 'staging' | 'development' | 'test';
const ENVIRONMENTS: TesseraEnvironment[] = ['production', 'staging', 'development', 'test'];

export type SslMode = 'disable' | 'require' | 'verify-full';

export interface DatabaseConfig {
  url: string;
  /** Connexions simultanées au plus (instance Heroku de 512 Mo, pooler Supabase) */
  poolMax: number;
  ssl: SslMode;
  /** Certificat d'autorité (PEM) pour verify-full */
  caCert?: string;
  /** Requêtes préparées : désactivées derrière le pooler en mode transaction (port 6543) */
  prepare: boolean;
  connectTimeoutSeconds: number;
  statementTimeoutMs: number;
}

export type DatabaseSetting =
  | { status: 'disabled' }
  | { status: 'misconfigured'; problem: string }
  | { status: 'configured'; config: DatabaseConfig };

export interface MonitoringConfig {
  dsn: string;
  environment: TesseraEnvironment;
  release?: string;
}

/**
 * Mode d'authentification, choisi par le serveur seul (variable d'environnement, jamais par une requête) :
 * - legacy : comptes de l'environnement (historique), seul mode actif par défaut ;
 * - supabase_test : l'application reste derrière les comptes historiques ; les parcours Supabase Auth
 *   (/compte/…, /api/account/…) sont actifs pour les essais, sans aucun accès à l'application ni aux données ;
 * - supabase : Supabase Auth protège l'application ; les comptes historiques ne sont plus acceptés.
 * Retour arrière : TESSERA_AUTH_MODE=legacy (aucune donnée supprimée).
 */
export type AuthMode = 'legacy' | 'supabase_test' | 'supabase';
const AUTH_MODES: AuthMode[] = ['legacy', 'supabase_test', 'supabase'];

export interface SupabaseAuthConfig {
  /** Adresse du service d'authentification (https://<projet>.supabase.co/auth/v1) */
  authUrl: string;
  /** Clé publiable (anon) : envoyée par le serveur seul au service d'authentification */
  publishableKey: string;
  /** Clés publiques de signature des jetons (JWKS) */
  jwksUrl: string;
  /** Émetteur attendu des jetons (iss) */
  issuer: string;
  /** Secret HS256 des projets restés sur l'ancienne signature symétrique ; sinon vérification par JWKS seulement */
  jwtSecret?: string;
  /** Origine publique de Tessera pour les liens des e-mails (https://…) */
  publicOrigin?: string;
  /** Inscription publique ouverte (TESSERA_SIGNUP=open) ; fermée par défaut */
  signupOpen: boolean;
}

export interface AuthSettings {
  mode: AuthMode;
  supabase: SupabaseAuthConfig | null;
}

/**
 * Offres et quotas (server/entitlements), choisis par le serveur seul :
 * - off (défaut) : aucune restriction par offre ; comportement inchangé pour tous les comptes ;
 * - enforce : droits de l'offre appliqués aux comptes clients Supabase (fichiers de données, appels IA, quotas
 *   persistants). Sans effet hors du mode d'authentification `supabase`. Le propriétaire n'est jamais restreint.
 * Retour arrière : TESSERA_ENTITLEMENTS=off (aucune donnée supprimée).
 *
 * Droits de données (TESSERA_DATA_RIGHTS, liste séparée par des virgules ; valeur connue : transfermarkt) : sources
 * tierces dont le propriétaire du produit a confirmé le droit de redistribution commerciale. Absent : aucune ; les
 * fonctions qui en dépendent (valeurs de marché, contrats, Recrutement) restent retenues pour tout compte client.
 */
export type EntitlementsMode = 'off' | 'enforce';
const ENTITLEMENTS_MODES: EntitlementsMode[] = ['off', 'enforce'];

export interface EntitlementSettings {
  mode: EntitlementsMode;
  /** Plafond quotidien des appels IA de tous les comptes clients (TESSERA_AI_GLOBAL_DAILY_CAP) ; absent : valeur du catalogue */
  globalAiDailyCap?: number;
  /** Droits de données confirmés (TESSERA_DATA_RIGHTS) ; vide : aucun */
  dataRights: DataRight[];
}

/**
 * Facturation (server/billing), choisie par le serveur seul (TESSERA_BILLING) :
 * - off (défaut) : aucune route de facturation, aucun appel à Stripe, tables de facturation jamais lues ;
 * - test : Stripe en mode essai uniquement. Clé secrète `sk_test_…` ou `rk_test_…` exigée : une clé de production
 *   est refusée, et tout objet ou événement Stripe marqué `livemode` l'est aussi. Paiement et portail ne sont ouverts
 *   qu'aux comptes listés dans TESSERA_BILLING_TEST_ACCOUNTS (uuid) : sans liste, personne ne peut souscrire.
 * Aucun mode réel n'existe dans cette version : l'encaissement demande une décision et une livraison séparées.
 * La facturation ne fait jamais tomber l'application : réglage absent, incomplet ou invalide = facturation
 * désactivée avec un avertissement (sans valeur), le reste du service inchangé.
 * Retour arrière : TESSERA_BILLING=off (aucune donnée supprimée ; les droits reviennent aux attributions manuelles).
 */
export type BillingMode = 'off' | 'test';

export interface BillingConfig {
  mode: 'test';
  /** Clé secrète Stripe (essai) ; jamais journalisée, jamais remise au navigateur */
  secretKey: string;
  /** Secret de signature du point d'entrée des webhooks (whsec_…) */
  webhookSecret: string;
  /** Prix Stripe de chaque offre payante (identifiants price_…), fixés ici et jamais par une requête */
  prices: { pro: string };
  /** Origine publique de Tessera pour les retours de paiement (https://…) */
  publicOrigin: string;
  /** Configuration du portail client (bpc_…) ; absente : configuration par défaut du compte Stripe */
  portalConfiguration?: string;
  /** Comptes autorisés à souscrire en mode essai (uuid Supabase Auth) */
  testAccounts: string[];
}

export type BillingSetting =
  | { status: 'disabled' }
  | { status: 'misconfigured'; problem: string }
  | { status: 'configured'; config: BillingConfig };

export interface SaasConfig {
  environment: TesseraEnvironment;
  release?: string;
  auth: AuthSettings;
  entitlements: EntitlementSettings;
  billing: BillingSetting;
  database: DatabaseSetting;
  /** Base indispensable au service (readiness et démarrage) ; faux en Phase 2 */
  databaseRequired: boolean;
  monitoring: MonitoringConfig | null;
  /** Avertissements de démarrage (sans valeur sensible) */
  warnings: string[];
}

export class ConfigError extends Error {
  constructor(message: string) { super(message); this.name = 'ConfigError'; }
}

type Env = Record<string, string | undefined>;
const value = (env: Env, name: string) => {
  const v = env[name]?.trim();
  return v ? v : undefined;
};
const flag = (env: Env, name: string) => /^(1|true|yes)$/i.test(value(env, name) ?? '');

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
export const DEFAULT_POOL_MAX = 5;
const MAX_POOL = 20;

/** Environnement : TESSERA_ENV, sinon production quand NODE_ENV=production, sinon développement */
export function resolveEnvironment(env: Env): TesseraEnvironment {
  const raw = value(env, 'TESSERA_ENV');
  if (raw) {
    if (!ENVIRONMENTS.includes(raw as TesseraEnvironment)) throw new ConfigError(`TESSERA_ENV invalide (attendu : ${ENVIRONMENTS.join(', ')}).`);
    return raw as TesseraEnvironment;
  }
  if (value(env, 'NODE_ENV') === 'production') return 'production';
  if (value(env, 'NODE_ENV') === 'test' || value(env, 'VITEST')) return 'test';
  return 'development';
}

/** Version publiée : TESSERA_RELEASE, sinon le commit fourni par Heroku (métadonnées du dyno, ou build) */
export function resolveRelease(env: Env): string | undefined {
  const raw = value(env, 'TESSERA_RELEASE') ?? value(env, 'HEROKU_SLUG_COMMIT') ?? value(env, 'SOURCE_VERSION');
  return raw && /^[A-Za-z0-9._-]{1,64}$/.test(raw) ? raw : undefined;
}

/**
 * Base Postgres (DATABASE_URL) : absente, mal configurée ou prête. Jamais d'exception : le problème est
 * décrit sans la valeur de la variable.
 */
export function parseDatabaseConfig(env: Env, environment: TesseraEnvironment): DatabaseSetting {
  const raw = value(env, 'DATABASE_URL');
  if (!raw) return { status: 'disabled' };
  const bad = (problem: string): DatabaseSetting => ({ status: 'misconfigured', problem });
  let url: URL;
  try { url = new URL(raw); } catch { return bad('DATABASE_URL illisible (URL postgres://… attendue).'); }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') return bad('DATABASE_URL : protocole postgres:// ou postgresql:// attendu.');
  if (!url.hostname) return bad('DATABASE_URL : hôte manquant.');
  if (url.pathname.replace(/^\//, '') === '') return bad('DATABASE_URL : nom de base manquant.');

  const local = LOCAL_HOSTS.has(url.hostname);
  const sslParam = url.searchParams.get('sslmode')?.toLowerCase();
  let ssl: SslMode;
  if (!sslParam) ssl = local ? 'disable' : 'require';
  else if (sslParam === 'disable') ssl = 'disable';
  else if (sslParam === 'require' || sslParam === 'prefer') ssl = 'require';
  else if (sslParam === 'verify-full' || sslParam === 'verify-ca') ssl = 'verify-full';
  else return bad('DATABASE_URL : sslmode inconnu (disable, require ou verify-full).');
  // Hors de cet ordinateur, jamais de connexion en clair en production ou en recette
  if (ssl === 'disable' && !local && (environment === 'production' || environment === 'staging')) {
    return bad('DATABASE_URL : sslmode=disable refusé hors connexion locale en production et en recette.');
  }

  let caCert: string | undefined;
  const ca = value(env, 'DATABASE_CA_CERT');
  if (ca) {
    if (!ca.includes('-----BEGIN CERTIFICATE-----')) return bad('DATABASE_CA_CERT : certificat PEM attendu.');
    caCert = ca;
    if (ssl === 'require') ssl = 'verify-full';
  }
  // verify-full sans DATABASE_CA_CERT : autorités de confiance du système (Node)

  let poolMax = DEFAULT_POOL_MAX;
  const pool = value(env, 'DATABASE_POOL_MAX');
  if (pool !== undefined) {
    const n = Number(pool);
    if (!Number.isInteger(n) || n < 1 || n > MAX_POOL) return bad(`DATABASE_POOL_MAX : entier de 1 à ${MAX_POOL} attendu.`);
    poolMax = n;
  }

  // Pooler Supabase en mode transaction (port 6543) : pas de requêtes préparées
  const prepareSetting = value(env, 'DATABASE_PREPARE');
  const prepare = prepareSetting !== undefined ? !/^(0|false|no)$/i.test(prepareSetting) : url.port !== '6543';

  // Le paramètre sslmode est retiré de l'URL transmise au client : le TLS est réglé explicitement
  url.searchParams.delete('sslmode');
  return {
    status: 'configured',
    config: { url: url.toString(), poolMax, ssl, ...(caCert ? { caCert } : {}), prepare, connectTimeoutSeconds: 10, statementTimeoutMs: 15_000 },
  };
}

/** Suivi des erreurs (SENTRY_DSN) : null s'il est absent ou invalide (avertissement) */
export function parseMonitoringConfig(env: Env, environment: TesseraEnvironment, release: string | undefined, warnings: string[]): MonitoringConfig | null {
  const dsn = value(env, 'SENTRY_DSN');
  if (!dsn) return null;
  let url: URL;
  try { url = new URL(dsn); } catch { warnings.push('SENTRY_DSN illisible : suivi des erreurs désactivé.'); return null; }
  if (url.protocol !== 'https:' || !url.username || !/^\/\d+$/.test(url.pathname)) {
    warnings.push('SENTRY_DSN invalide (https://<clé>@<hôte>/<projet> attendu) : suivi des erreurs désactivé.');
    return null;
  }
  // Données hébergées dans l'UE (RGPD) : région Sentry de Francfort, hôtes *.de.sentry.io
  // Hors UE : refusé (le suivi reste désactivé), pour qu'aucune trace ne parte hors de l'UE par mégarde
  if (url.hostname.endsWith('sentry.io') && !url.hostname.endsWith('.de.sentry.io')) {
    warnings.push('SENTRY_DSN : projet hors de la région UE de Sentry (*.de.sentry.io attendu) : suivi des erreurs désactivé.');
    return null;
  }
  return { dsn, environment, ...(release ? { release } : {}) };
}

const isLocalUrl = (u: URL) => LOCAL_HOSTS.has(u.hostname);

/**
 * Authentification : mode et configuration Supabase. Lève ConfigError si un mode Supabase est demandé sans
 * configuration complète et valide (jamais de démarrage à moitié configuré). Messages sans valeur.
 */
/** Rôle porté par une ancienne clé d'API Supabase (JWT « anon » ou « service_role ») ; null pour tout autre format */
function legacyKeyRole(key: string): string | null {
  const parts = key.split('.');
  if (parts.length !== 3) return null;
  try {
    const role = (JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { role?: unknown }).role;
    return typeof role === 'string' ? role : null;
  } catch { return null; }
}

export function parseAuthSettings(env: Env): AuthSettings {
  const raw = value(env, 'TESSERA_AUTH_MODE') ?? 'legacy';
  if (!AUTH_MODES.includes(raw as AuthMode)) throw new ConfigError(`TESSERA_AUTH_MODE invalide (attendu : ${AUTH_MODES.join(', ')}).`);
  const mode = raw as AuthMode;
  const projectUrl = value(env, 'SUPABASE_URL');
  const authOverride = value(env, 'SUPABASE_AUTH_URL');
  if (!projectUrl && !authOverride) {
    if (mode !== 'legacy') throw new ConfigError(`TESSERA_AUTH_MODE=${mode} exige SUPABASE_URL et SUPABASE_PUBLISHABLE_KEY.`);
    return { mode, supabase: null };
  }
  const parse = (name: string, v: string) => {
    let u: URL;
    try { u = new URL(v); } catch { throw new ConfigError(`${name} illisible (URL attendue).`); }
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocalUrl(u))) throw new ConfigError(`${name} : https:// attendu (http:// seulement en local).`);
    return u;
  };
  const authUrl = authOverride
    ? parse('SUPABASE_AUTH_URL', authOverride).toString().replace(/\/+$/, '')
    : `${parse('SUPABASE_URL', projectUrl!).origin}/auth/v1`;
  const publishableKey = value(env, 'SUPABASE_PUBLISHABLE_KEY') ?? value(env, 'SUPABASE_ANON_KEY');
  if (!publishableKey) throw new ConfigError('SUPABASE_PUBLISHABLE_KEY (ou SUPABASE_ANON_KEY) manquante.');
  if (/^sb_secret_|service_role/i.test(publishableKey) || legacyKeyRole(publishableKey) === 'service_role') throw new ConfigError('SUPABASE_PUBLISHABLE_KEY contient une clé secrète : seule la clé publiable est acceptée.');
  const jwtSecret = value(env, 'SUPABASE_JWT_SECRET');
  if (jwtSecret !== undefined && jwtSecret.length < 32) throw new ConfigError('SUPABASE_JWT_SECRET trop court (32 caractères au minimum).');
  let publicOrigin: string | undefined;
  const origin = value(env, 'TESSERA_PUBLIC_ORIGIN') ?? value(env, 'SCOUTVISION_PUBLIC_ORIGIN');
  if (origin) publicOrigin = parse('TESSERA_PUBLIC_ORIGIN', origin).origin;
  return {
    mode,
    supabase: {
      authUrl, publishableKey, jwksUrl: `${authUrl}/.well-known/jwks.json`, issuer: authUrl,
      ...(jwtSecret ? { jwtSecret } : {}), ...(publicOrigin ? { publicOrigin } : {}),
      signupOpen: value(env, 'TESSERA_SIGNUP') === 'open',
    },
  };
}

/** Offres : mode et plafond global. Lève ConfigError pour une valeur explicite invalide. */
export function parseEntitlementSettings(env: Env): EntitlementSettings {
  const raw = value(env, 'TESSERA_ENTITLEMENTS') ?? 'off';
  if (!ENTITLEMENTS_MODES.includes(raw as EntitlementsMode)) throw new ConfigError(`TESSERA_ENTITLEMENTS invalide (attendu : ${ENTITLEMENTS_MODES.join(', ')}).`);
  const cap = value(env, 'TESSERA_AI_GLOBAL_DAILY_CAP');
  if (cap !== undefined && !/^\d{1,7}$/.test(cap)) throw new ConfigError('TESSERA_AI_GLOBAL_DAILY_CAP invalide (entier positif ou nul attendu).');
  const dataRights = [...new Set((value(env, 'TESSERA_DATA_RIGHTS') ?? '').split(',').map(r => r.trim().toLowerCase()).filter(Boolean))];
  const unknown = dataRights.filter(r => !isDataRight(r));
  // Une faute de frappe ne doit ni ouvrir ni fermer en silence une source de données
  if (unknown.length > 0) throw new ConfigError(`TESSERA_DATA_RIGHTS invalide (valeurs connues : ${DATA_RIGHTS.join(', ')}).`);
  return { mode: raw as EntitlementsMode, ...(cap !== undefined ? { globalAiDailyCap: Number(cap) } : {}), dataRights: dataRights.filter(isDataRight) };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Facturation : désactivée, mal configurée (désactivée avec un avertissement) ou prête. Ne lève jamais : un
 * réglage de facturation ne doit pas empêcher l'application football de démarrer. Messages sans valeur.
 */
export function parseBillingSettings(env: Env, context: { auth: AuthSettings; entitlements: EntitlementSettings; database: DatabaseSetting }): BillingSetting {
  const raw = (value(env, 'TESSERA_BILLING') ?? 'off').toLowerCase();
  if (raw === 'off') return { status: 'disabled' };
  const bad = (problem: string): BillingSetting => ({ status: 'misconfigured', problem });
  if (raw === 'live') return bad('TESSERA_BILLING=live : l\'encaissement réel n\'existe pas dans cette version (valeurs : off, test).');
  if (raw !== 'test') return bad('TESSERA_BILLING invalide (attendu : off, test).');
  if (context.auth.mode !== 'supabase') return bad(`TESSERA_BILLING=test exige TESSERA_AUTH_MODE=supabase (mode actuel : ${context.auth.mode}).`);
  if (context.entitlements.mode !== 'enforce') return bad('TESSERA_BILLING=test exige TESSERA_ENTITLEMENTS=enforce.');
  if (context.database.status !== 'configured') return bad('TESSERA_BILLING=test exige une base configurée (DATABASE_URL).');

  const secretKey = value(env, 'STRIPE_SECRET_KEY');
  if (!secretKey) return bad('STRIPE_SECRET_KEY absente.');
  if (/^(sk|rk)_live_/.test(secretKey)) return bad('STRIPE_SECRET_KEY est une clé de production : seule une clé d\'essai (sk_test_… ou rk_test_…) est acceptée.');
  if (!/^(sk|rk)_test_[A-Za-z0-9]{8,250}$/.test(secretKey)) return bad('STRIPE_SECRET_KEY invalide (clé d\'essai sk_test_… ou rk_test_… attendue).');
  const webhookSecret = value(env, 'STRIPE_WEBHOOK_SECRET');
  if (!webhookSecret) return bad('STRIPE_WEBHOOK_SECRET absent.');
  if (!/^whsec_[A-Za-z0-9+/=_-]{8,250}$/.test(webhookSecret)) return bad('STRIPE_WEBHOOK_SECRET invalide (whsec_… attendu).');
  const pro = value(env, 'TESSERA_BILLING_PRICE_PRO');
  if (!pro) return bad('TESSERA_BILLING_PRICE_PRO absent (identifiant du prix Stripe de l\'offre Pro).');
  if (!/^price_[A-Za-z0-9_]{1,120}$/.test(pro)) return bad('TESSERA_BILLING_PRICE_PRO invalide (price_… attendu).');
  const portalConfiguration = value(env, 'STRIPE_PORTAL_CONFIGURATION');
  if (portalConfiguration !== undefined && !/^bpc_[A-Za-z0-9_]{1,120}$/.test(portalConfiguration)) return bad('STRIPE_PORTAL_CONFIGURATION invalide (bpc_… attendu).');

  // Retours de paiement : origine fixée par le serveur, jamais lue dans une requête
  const publicOrigin = context.auth.supabase?.publicOrigin;
  if (!publicOrigin) return bad('TESSERA_BILLING=test exige TESSERA_PUBLIC_ORIGIN (adresses de retour du paiement).');

  const testAccounts = [...new Set((value(env, 'TESSERA_BILLING_TEST_ACCOUNTS') ?? '').split(',').map(a => a.trim().toLowerCase()).filter(Boolean))];
  if (testAccounts.some(a => !UUID.test(a))) return bad('TESSERA_BILLING_TEST_ACCOUNTS invalide (uuid de comptes séparés par des virgules).');

  return {
    status: 'configured',
    config: { mode: 'test', secretKey, webhookSecret, prices: { pro }, publicOrigin, ...(portalConfiguration ? { portalConfiguration } : {}), testAccounts },
  };
}

/**
 * Configuration SaaS complète. Lève ConfigError seulement pour un réglage explicite invalide
 * (TESSERA_ENV) ou pour une base exigée (TESSERA_DATABASE_REQUIRED=1) absente ou mal configurée.
 */
export function loadSaasConfig(env: Env): SaasConfig {
  const environment = resolveEnvironment(env);
  const release = resolveRelease(env);
  const warnings: string[] = [];
  const database = parseDatabaseConfig(env, environment);
  const auth = parseAuthSettings(env);
  // Comptes Supabase : profils, propriétaire et sessions vivent dans la base, indispensable dès qu'un mode Supabase est actif
  const databaseRequired = flag(env, 'TESSERA_DATABASE_REQUIRED') || auth.mode !== 'legacy';
  if (databaseRequired && database.status !== 'configured') {
    const reason = auth.mode !== 'legacy' ? `TESSERA_AUTH_MODE=${auth.mode}` : 'TESSERA_DATABASE_REQUIRED=1';
    throw new ConfigError(database.status === 'disabled'
      ? `${reason} mais DATABASE_URL est absente.`
      : `${reason} mais la base est mal configurée : ${database.problem}`);
  }
  if (database.status === 'misconfigured') warnings.push(`Base SaaS désactivée : ${database.problem}`);
  // Liens des e-mails (confirmation, mot de passe) : sans origine publique, ils reprennent l'hôte de la requête ;
  // seule la liste des adresses autorisées de Supabase empêche alors un en-tête Host forgé de les détourner
  if (auth.mode !== 'legacy' && auth.supabase && !auth.supabase.publicOrigin) warnings.push(`TESSERA_AUTH_MODE=${auth.mode} sans TESSERA_PUBLIC_ORIGIN : les liens des e-mails reprennent l'hôte de la requête ; fixer l'origine publique.`);
  const monitoring = parseMonitoringConfig(env, environment, release, warnings);
  const entitlements = parseEntitlementSettings(env);
  if (entitlements.mode === 'enforce' && auth.mode !== 'supabase') warnings.push(`TESSERA_ENTITLEMENTS=enforce sans effet en mode d'authentification ${auth.mode} : les offres ne s'appliquent qu'aux comptes Supabase (mode supabase).`);
  const billing = parseBillingSettings(env, { auth, entitlements, database });
  if (billing.status === 'misconfigured') warnings.push(`Facturation désactivée : ${billing.problem}`);
  else if (billing.status === 'configured' && billing.config.testAccounts.length === 0) warnings.push('Facturation en mode essai sans compte autorisé (TESSERA_BILLING_TEST_ACCOUNTS vide) : personne ne peut souscrire.');
  return { environment, ...(release ? { release } : {}), auth, entitlements, billing, database, databaseRequired, monitoring, warnings };
}
