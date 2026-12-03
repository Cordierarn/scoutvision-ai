import { describe, expect, it } from 'vitest';
import { ConfigError, DEFAULT_POOL_MAX, loadSaasConfig, parseDatabaseConfig, resolveEnvironment, resolveRelease } from './config';

// Identifiants fictifs : le mot de passe ne doit jamais réapparaître dans un message
const SECRET = 'mot-de-passe-fictif-9f3k';
const REMOTE = `postgres://tessera_app:${SECRET}@db.exemple.invalid:5432/postgres`;

const allMessages = (env: Record<string, string>) => {
  try {
    const c = loadSaasConfig(env);
    return [...c.warnings, c.database.status === 'misconfigured' ? c.database.problem : ''].join(' ');
  } catch (error) { return (error as Error).message; }
};

describe('environnement et version', () => {
  it('TESSERA_ENV explicite, sinon NODE_ENV', () => {
    expect(resolveEnvironment({ TESSERA_ENV: 'staging', NODE_ENV: 'production' })).toBe('staging');
    expect(resolveEnvironment({ NODE_ENV: 'production' })).toBe('production');
    expect(resolveEnvironment({})).toBe('development');
    expect(() => resolveEnvironment({ TESSERA_ENV: 'prod' })).toThrow(ConfigError);
  });

  it('version : TESSERA_RELEASE, puis le commit Heroku ; valeur suspecte ignorée', () => {
    expect(resolveRelease({ TESSERA_RELEASE: 'v1.2.3', HEROKU_SLUG_COMMIT: 'abc' })).toBe('v1.2.3');
    expect(resolveRelease({ HEROKU_SLUG_COMMIT: 'c346534078bc' })).toBe('c346534078bc');
    expect(resolveRelease({ TESSERA_RELEASE: 'pas une version ; rm -rf' })).toBeUndefined();
    expect(resolveRelease({})).toBeUndefined();
  });
});

describe('base Postgres (DATABASE_URL)', () => {
  it('absente : désactivée, sans avertissement', () => {
    const c = loadSaasConfig({ NODE_ENV: 'production' });
    expect(c.database).toEqual({ status: 'disabled' });
    expect(c.databaseRequired).toBe(false);
    expect(c.warnings).toEqual([]);
  });

  it('distante : TLS exigé par défaut, pool par défaut, requêtes préparées', () => {
    const d = parseDatabaseConfig({ DATABASE_URL: REMOTE }, 'production');
    expect(d.status).toBe('configured');
    if (d.status !== 'configured') return;
    expect(d.config).toMatchObject({ ssl: 'require', poolMax: DEFAULT_POOL_MAX, prepare: true, connectTimeoutSeconds: 10, statementTimeoutMs: 15_000 });
  });

  it('locale : TLS désactivé par défaut ; sslmode retiré de l\'URL transmise', () => {
    const d = parseDatabaseConfig({ DATABASE_URL: 'postgres://postgres@127.0.0.1:55432/tessera?sslmode=disable' }, 'development');
    expect(d.status === 'configured' && d.config.ssl).toBe('disable');
    expect(d.status === 'configured' && d.config.url).not.toContain('sslmode');
  });

  it('pooler en mode transaction (port 6543) : requêtes préparées désactivées ; DATABASE_PREPARE prioritaire', () => {
    const url = REMOTE.replace(':5432', ':6543');
    expect((parseDatabaseConfig({ DATABASE_URL: url }, 'production') as { config: { prepare: boolean } }).config.prepare).toBe(false);
    expect((parseDatabaseConfig({ DATABASE_URL: url, DATABASE_PREPARE: 'true' }, 'production') as { config: { prepare: boolean } }).config.prepare).toBe(true);
  });

  it('certificat fourni : verify-full ; certificat invalide : refusé', () => {
    const pem = '-----BEGIN CERTIFICATE-----\nMIIBfictif\n-----END CERTIFICATE-----';
    const d = parseDatabaseConfig({ DATABASE_URL: REMOTE, DATABASE_CA_CERT: pem }, 'production');
    expect(d.status === 'configured' && d.config.ssl).toBe('verify-full');
    expect(d.status === 'configured' && d.config.caCert).toBe(pem);
    expect(parseDatabaseConfig({ DATABASE_URL: REMOTE, DATABASE_CA_CERT: 'n\'importe quoi' }, 'production').status).toBe('misconfigured');
  });

  it.each([
    ['URL illisible', 'pas une url'],
    ['mauvais protocole', `mysql://u:${SECRET}@h/db`],
    ['base manquante', `postgres://u:${SECRET}@db.exemple.invalid:5432`],
    ['sslmode inconnu', `${REMOTE}?sslmode=peut-etre`],
    ['TLS désactivé vers un hôte distant en production', `${REMOTE}?sslmode=disable`],
  ])('mal configurée (%s) : désactivée, avertissement sans la valeur', (_label, url) => {
    const c = loadSaasConfig({ NODE_ENV: 'production', DATABASE_URL: url });
    expect(c.database.status).toBe('misconfigured');
    expect(c.warnings.join(' ')).toMatch(/DATABASE_URL/);
    expect(allMessages({ NODE_ENV: 'production', DATABASE_URL: url })).not.toContain(SECRET);
  });

  it('DATABASE_POOL_MAX hors bornes : mal configurée', () => {
    for (const v of ['0', '21', '2.5', 'beaucoup']) expect(parseDatabaseConfig({ DATABASE_URL: REMOTE, DATABASE_POOL_MAX: v }, 'production').status).toBe('misconfigured');
    expect((parseDatabaseConfig({ DATABASE_URL: REMOTE, DATABASE_POOL_MAX: '3' }, 'production') as { config: { poolMax: number } }).config.poolMax).toBe(3);
  });

  it('TESSERA_DATABASE_REQUIRED=1 : base absente ou mal configurée = erreur de démarrage, sans la valeur', () => {
    expect(() => loadSaasConfig({ TESSERA_DATABASE_REQUIRED: '1' })).toThrow(/DATABASE_URL est absente/);
    expect(() => loadSaasConfig({ TESSERA_DATABASE_REQUIRED: '1', NODE_ENV: 'production', DATABASE_URL: `${REMOTE}?sslmode=disable` })).toThrow(ConfigError);
    expect(allMessages({ TESSERA_DATABASE_REQUIRED: '1', NODE_ENV: 'production', DATABASE_URL: `${REMOTE}?sslmode=disable` })).not.toContain(SECRET);
    expect(loadSaasConfig({ TESSERA_DATABASE_REQUIRED: '1', DATABASE_URL: REMOTE }).databaseRequired).toBe(true);
  });
});

describe('suivi des erreurs (SENTRY_DSN)', () => {
  const DSN = 'https://clefpubliquefictive@o1.ingest.de.sentry.io/4500000000000001';

  it('absent : désactivé ; valide : environnement et version transmis', () => {
    expect(loadSaasConfig({}).monitoring).toBeNull();
    expect(loadSaasConfig({ SENTRY_DSN: DSN, TESSERA_ENV: 'staging', TESSERA_RELEASE: 'abc123' }).monitoring).toEqual({ dsn: DSN, environment: 'staging', release: 'abc123' });
  });

  it('invalide : désactivé avec avertissement, jamais d\'erreur de démarrage', () => {
    for (const dsn of ['pas un dsn', 'http://clef@o1.ingest.de.sentry.io/1', 'https://o1.ingest.de.sentry.io/1', 'https://clef@o1.ingest.de.sentry.io/projet']) {
      const c = loadSaasConfig({ SENTRY_DSN: dsn });
      expect(c.monitoring).toBeNull();
      expect(c.warnings.join(' ')).toMatch(/SENTRY_DSN/);
    }
  });

  it('projet hors de la région UE : accepté, avec avertissement', () => {
    const c = loadSaasConfig({ SENTRY_DSN: 'https://clef@o1.ingest.us.sentry.io/1' });
    expect(c.monitoring).not.toBeNull();
    expect(c.warnings.join(' ')).toMatch(/région UE/);
  });
});

describe('mode d\'authentification (TESSERA_AUTH_MODE)', () => {
  const DB = 'postgres://postgres@127.0.0.1:5432/tessera';
  const SB = { SUPABASE_URL: 'https://projet-fictif.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_cle_fictive' };
  /** Ancienne clé d'API fictive (JWT non signé pour l'essai) portant un rôle */
  const LEGACY_KEY = (role: string) => [{ alg: 'HS256', typ: 'JWT' }, { iss: 'supabase', ref: 'projetfictif', role, iat: 1, exp: 2 }, 'signature-fictive']
    .map(part => Buffer.from(typeof part === 'string' ? part : JSON.stringify(part)).toString('base64url')).join('.');

  it('défaut : legacy, sans Supabase ni base exigée', () => {
    const c = loadSaasConfig({});
    expect(c.auth).toEqual({ mode: 'legacy', supabase: null });
    expect(c.databaseRequired).toBe(false);
  });

  it('mode Supabase : configuration complète, base exigée, inscription fermée par défaut', () => {
    const c = loadSaasConfig({ TESSERA_AUTH_MODE: 'supabase_test', DATABASE_URL: DB, ...SB });
    expect(c.databaseRequired).toBe(true);
    expect(c.auth.supabase).toEqual({
      authUrl: 'https://projet-fictif.supabase.co/auth/v1', publishableKey: 'sb_publishable_cle_fictive',
      jwksUrl: 'https://projet-fictif.supabase.co/auth/v1/.well-known/jwks.json', issuer: 'https://projet-fictif.supabase.co/auth/v1', signupOpen: false,
    });
    expect(loadSaasConfig({ TESSERA_AUTH_MODE: 'supabase', DATABASE_URL: DB, TESSERA_SIGNUP: 'open', ...SB }).auth.supabase?.signupOpen).toBe(true);
    expect(loadSaasConfig({ TESSERA_AUTH_MODE: 'supabase', DATABASE_URL: DB, TESSERA_SIGNUP: 'oui', ...SB }).auth.supabase?.signupOpen).toBe(false);
  });

  it.each([
    [{ TESSERA_AUTH_MODE: 'admin' }, /TESSERA_AUTH_MODE invalide/],
    [{ TESSERA_AUTH_MODE: 'supabase', DATABASE_URL: DB }, /SUPABASE_URL/],
    [{ TESSERA_AUTH_MODE: 'supabase', ...SB }, /DATABASE_URL est absente/],
    [{ TESSERA_AUTH_MODE: 'supabase', DATABASE_URL: DB, SUPABASE_URL: SB.SUPABASE_URL }, /SUPABASE_PUBLISHABLE_KEY/],
    [{ TESSERA_AUTH_MODE: 'supabase', DATABASE_URL: DB, ...SB, SUPABASE_URL: 'http://projet.supabase.co' }, /https/],
    [{ TESSERA_AUTH_MODE: 'supabase', DATABASE_URL: DB, ...SB, SUPABASE_PUBLISHABLE_KEY: 'sb_secret_valeur_fictive' }, /clé secrète/],
    // Ancienne clé d'API au format JWT : le rôle service_role n'est lisible qu'une fois la charge utile décodée
    [{ TESSERA_AUTH_MODE: 'supabase', DATABASE_URL: DB, ...SB, SUPABASE_PUBLISHABLE_KEY: LEGACY_KEY('service_role') }, /clé secrète/],
    [{ TESSERA_AUTH_MODE: 'supabase', DATABASE_URL: DB, ...SB, SUPABASE_JWT_SECRET: 'court' }, /SUPABASE_JWT_SECRET/],
  ])('configuration refusée au démarrage, sans la valeur (%#)', (env, message) => {
    expect(() => loadSaasConfig(env as Record<string, string>)).toThrow(message);
    try { loadSaasConfig(env as Record<string, string>); } catch (e) { expect((e as Error).message).not.toMatch(/sb_secret_valeur_fictive|sb_publishable_cle_fictive|signature-fictive|eyJ/); }
  });

  it('ancienne clé « anon » (JWT) : acceptée comme clé publiable', () => {
    const c = loadSaasConfig({ TESSERA_AUTH_MODE: 'supabase_test', DATABASE_URL: DB, ...SB, SUPABASE_PUBLISHABLE_KEY: LEGACY_KEY('anon') });
    expect(c.auth.supabase?.publishableKey).toBe(LEGACY_KEY('anon'));
  });

  it('service local (essais) : SUPABASE_AUTH_URL en http://127.0.0.1 accepté', () => {
    const c = loadSaasConfig({ TESSERA_AUTH_MODE: 'supabase_test', DATABASE_URL: DB, SUPABASE_AUTH_URL: 'http://127.0.0.1:9999', SUPABASE_PUBLISHABLE_KEY: 'x' });
    expect(c.auth.supabase).toMatchObject({ authUrl: 'http://127.0.0.1:9999', issuer: 'http://127.0.0.1:9999', jwksUrl: 'http://127.0.0.1:9999/.well-known/jwks.json' });
  });
});

describe('offres (TESSERA_ENTITLEMENTS)', () => {
  it('non appliquées par défaut ; aucune variable requise', () => {
    expect(loadSaasConfig({}).entitlements).toEqual({ mode: 'off', dataRights: [] });
    expect(loadSaasConfig({ TESSERA_ENTITLEMENTS: 'off' }).entitlements.mode).toBe('off');
  });
  it('valeur inconnue ou plafond illisible : refus de démarrer', () => {
    expect(() => loadSaasConfig({ TESSERA_ENTITLEMENTS: 'on' })).toThrow(/TESSERA_ENTITLEMENTS invalide/);
    expect(() => loadSaasConfig({ TESSERA_ENTITLEMENTS: 'Enforce' })).toThrow(ConfigError);
    for (const cap of ['-1', 'beaucoup', '1.5', '12345678']) expect(() => loadSaasConfig({ TESSERA_AI_GLOBAL_DAILY_CAP: cap }), cap).toThrow(/TESSERA_AI_GLOBAL_DAILY_CAP/);
  });
  it('plafond global lu, zéro compris', () => {
    expect(loadSaasConfig({ TESSERA_AI_GLOBAL_DAILY_CAP: '0' }).entitlements).toEqual({ mode: 'off', globalAiDailyCap: 0, dataRights: [] });
    expect(loadSaasConfig({ TESSERA_AI_GLOBAL_DAILY_CAP: '250' }).entitlements.globalAiDailyCap).toBe(250);
  });
  it('droits de données : aucun par défaut ; une valeur inconnue refuse le démarrage (ni ouverture ni fermeture silencieuse)', () => {
    expect(loadSaasConfig({ TESSERA_ENTITLEMENTS: 'enforce' }).entitlements.dataRights).toEqual([]);
    expect(loadSaasConfig({ TESSERA_DATA_RIGHTS: '' }).entitlements.dataRights).toEqual([]);
    for (const ok of ['transfermarkt', ' Transfermarkt ', 'transfermarkt,transfermarkt', 'transfermarkt,']) expect(loadSaasConfig({ TESSERA_DATA_RIGHTS: ok }).entitlements.dataRights, ok).toEqual(['transfermarkt']);
    for (const bad of ['all', '*', 'true', '1', 'transfermarkt,pitchapi', 'transfermarkt;x']) expect(() => loadSaasConfig({ TESSERA_DATA_RIGHTS: bad }), bad).toThrow(/TESSERA_DATA_RIGHTS invalide/);
  });
  it('enforce hors du mode supabase : démarrage maintenu, avertissement (un retour arrière de l\'authentification ne bloque jamais la release)', () => {
    const config = loadSaasConfig({ TESSERA_ENTITLEMENTS: 'enforce' });
    expect(config.entitlements.mode).toBe('enforce');
    expect(config.warnings.join(' ')).toMatch(/TESSERA_ENTITLEMENTS=enforce sans effet en mode d'authentification legacy/);
  });
});

