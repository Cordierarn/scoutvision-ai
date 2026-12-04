/**
 * ScoutVision - serveur de production (Node, sans dépendance supplémentaire)
 *
 * Sert dist/ (application et page de connexion), /data/* depuis le dossier de données privé,
 * /cdn/* (photos et logos), /api/auth/* et les endpoints Gemini, le tout derrière le garde
 * d'accès de server/privateServer.ts. Refuse de démarrer sans authentification complète et
 * valide (fail closed). Construit par `npm run build` dans dist-server/, lancé par `npm start`.
 *
 * Variables (serveur uniquement, jamais VITE_) : voir docs/deployment.md.
 */

import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { AuthConfigError, loadAuthConfig } from './auth';
import { chainMiddlewares, createPrivateServer, requestOrigin } from './privateServer';
import { scoutReportMiddleware } from './scoutReportPlugin';
import { dataInstalled, syncData } from './dataSync';
import { ConfigError, loadSaasConfig } from './config';
import { createMonitor } from './monitoring';
import { clientErrorsMiddleware } from './clientErrors';
import { Database, createDatabase } from './db/client';
import { DatabaseProbe, readinessReport } from './readiness';
import { createAccountsFromConfig } from './account/factory';
import { createEntitlementService } from './entitlements/service';
import { postgresUsageStore } from './entitlements/usage';
import { billingAwareUsageStore } from './billing/entitlements';
import { createBillingService } from './billing/service';
import { postgresBillingStore } from './billing/store';
import { createStripeGateway } from './billing/stripeGateway';
import { pendingFeatures } from './entitlements/plans';
import { errorFields, formatLog, redact } from './log';
import { contactEmailFrom, createSiteService, siteIndexingFrom } from './site/service';
import { analyticsConfigFrom } from './site/analyticsConfig';
import { renderSitePage } from './site/render';

const env = process.env;
const flag = (name: string, fallback: boolean) => (env[name] === undefined || env[name] === '' ? fallback : /^(1|true|yes)$/i.test(env[name]!));

function fail(message: string): never {
  console.error(`ScoutVision ne démarre pas : ${message}`);
  process.exit(1);
}

let auth;
try {
  auth = loadAuthConfig(env);
} catch (error) {
  fail(error instanceof AuthConfigError ? error.message : 'configuration d\'authentification illisible.');
}

// Infrastructure SaaS (Phase 2) : environnement, base Postgres, suivi des erreurs. Une base absente ou mal
// configurée n'arrête pas l'application football, sauf TESSERA_DATABASE_REQUIRED=1 (voir docs/database.md).
let saas;
try {
  saas = loadSaasConfig(env);
} catch (error) {
  fail(error instanceof ConfigError ? error.message : 'configuration SaaS illisible.');
}
saas.warnings.forEach(w => console.warn(w));
// Comptes historiques : obligatoires tant qu'ils protègent l'application (modes legacy et supabase_test) ;
// en mode supabase, gardés s'ils sont configurés (retour arrière par TESSERA_AUTH_MODE=legacy)
if (!auth && saas.auth.mode !== 'supabase') fail('SCOUTVISION_AUTH_USER, SCOUTVISION_AUTH_PASSWORD_HASH et SCOUTVISION_SESSION_SECRET sont obligatoires en production (mode legacy ou supabase_test).');
const monitor = createMonitor(saas.monitoring);
const database: Database | null = saas.database.status === 'configured' ? createDatabase(saas.database.config) : null;
const probe = database
  ? new DatabaseProbe(ms => database.ping(ms), {
    onChange: (status, detail) => (status === 'ok' ? console.log('Base SaaS joignable.') : console.warn(`Base SaaS indisponible${detail ? ` : ${redact(detail, 200)}` : ''}.`)),
  })
  : null;
const databaseStatus = () => (probe ? probe.status() : saas.database.status === 'misconfigured' ? 'misconfigured' as const : 'disabled' as const);

// Heroku (variable DYNO présente sur chaque dyno) : le routeur est le seul point d'entrée du dyno ;
// il ajoute l'adresse du client à droite de X-Forwarded-For et fixe X-Forwarded-Proto
const onHeroku = !!env.DYNO;
const trustProxy = flag('SCOUTVISION_TRUST_PROXY', onHeroku);
const secureCookies = flag('SCOUTVISION_COOKIE_SECURE', true);
const hsts = flag('SCOUTVISION_HSTS', secureCookies && trustProxy);
const distDir = path.resolve(env.SCOUTVISION_DIST_DIR || 'dist');
const dataDir = path.resolve(env.SCOUTVISION_DATA_DIR || 'public/data');
const allowedOrigins = [env.SCOUTVISION_PUBLIC_ORIGIN, env.TESSERA_PUBLIC_ORIGIN]
  .filter((o): o is string => !!o)
  .map(o => { try { return new URL(o).origin; } catch { return fail(`origine publique invalide : ${o}`); } });
const port = Number(env.PORT) || 10000;

const accounts = createAccountsFromConfig(saas, database, { secureCookies, trustProxy, allowedOrigins });

// Offres et quotas : appliqués aux comptes Supabase seulement, sur décision explicite (TESSERA_ENTITLEMENTS=enforce)
// Facturation (TESSERA_BILLING=test, Stripe en mode essai) : état des abonnements synchronisé en base ; les droits
// d'un compte s'en déduisent à la lecture. Désactivée ou mal configurée : aucune route, aucune lecture, aucun appel.
const billingConfig = saas.billing.status === 'configured' && saas.entitlements.mode === 'enforce' && saas.auth.mode === 'supabase' && database ? saas.billing.config : null;
const billingStore = billingConfig && database ? postgresBillingStore(database.sql) : null;

const entitlements = saas.entitlements.mode === 'enforce' && saas.auth.mode === 'supabase' && database
  ? createEntitlementService({
    store: billingStore ? billingAwareUsageStore(postgresUsageStore(database.sql), billingStore, { livemode: false }) : postgresUsageStore(database.sql), dataDir,
    ...(saas.entitlements.globalAiDailyCap !== undefined ? { globalAiDailyCap: saas.entitlements.globalAiDailyCap } : {}),
    dataRights: saas.entitlements.dataRights,
  })
  : null;

const billing = billingConfig && billingStore && entitlements
  ? createBillingService({
    config: billingConfig, store: billingStore,
    gateway: createStripeGateway({ secretKey: billingConfig.secretKey, webhookSecret: billingConfig.webhookSecret }, [billingConfig.prices.pro]),
    onSynced: userId => entitlements.invalidate(userId),
  })
  : null;

// Pages publiques (accueil, fonctionnalités, offres, aide, projets de pages légales) : rendues par ce serveur depuis
// le gabarit du build. Indexation fermée par défaut (TESSERA_SITE_INDEXING=on pour l'ouvrir) ; page Contact seulement
// avec une adresse publiée (TESSERA_CONTACT_EMAIL). Build sans gabarit : comportement historique.
const siteTemplate = path.join(distDir, 'site.html');
// Mesure d'audience des pages publiques : désactivée sauf TESSERA_ANALYTICS explicite (phase 5E)
const siteAnalytics = analyticsConfigFrom(env);
if (siteAnalytics.warning) console.warn(siteAnalytics.warning);
let siteHtml: string | null = null;
const site = existsSync(siteTemplate)
  ? createSiteService({
    indexable: siteIndexingFrom(env),
    contactEmail: contactEmailFrom(env.TESSERA_CONTACT_EMAIL),
    signUpOpen: saas.auth.mode === 'supabase' && !!saas.auth.supabase?.signupOpen,
    withheld: pendingFeatures(saas.entitlements.dataRights),
    publicOrigin: allowedOrigins[0] ?? null,
    analytics: siteAnalytics.settings,
  }, {
    template: () => (siteHtml ??= readFileSync(siteTemplate, 'utf8')),
    render: renderSitePage,
    requestOrigin: req => requestOrigin(req, { trustProxy }),
    cache: true,
  })
  : null;
if (env.TESSERA_CONTACT_EMAIL && !contactEmailFrom(env.TESSERA_CONTACT_EMAIL)) console.warn('TESSERA_CONTACT_EMAIL invalide : page Contact désactivée.');

const handler = createPrivateServer({
  mode: 'production',
  auth: auth ?? null,
  authMode: saas.auth.mode,
  ...(accounts ? { accounts } : {}),
  ...(entitlements ? { entitlements } : {}),
  ...(billing ? { billing } : {}),
  distDir,
  dataDir,
  secureCookies,
  trustProxy,
  allowedOrigins,
  hsts,
  cdn: 'proxy',
  api: chainMiddlewares(clientErrorsMiddleware({ monitor, trustProxy }), scoutReportMiddleware({
    apiKey: env.GEMINI_API_KEY || undefined, model: env.GEMINI_MODEL || undefined,
    anthropicApiKey: env.ANTHROPIC_API_KEY || undefined, claudeModel: env.CLAUDE_MODEL || undefined, claudeEffort: env.CLAUDE_EFFORT || undefined,
    textModels: env.GEMINI_TEXT_MODELS || undefined, searchModels: env.GEMINI_SEARCH_MODELS || undefined,
    // Limite de débit IA : même lecture de X-Forwarded-For que le garde
    trustProxy,
    // Routeur Heroku : 30 s au plus avant la première réponse ; le serveur répond avant (25 s)
    deadlineMs: Number(env.SCOUTVISION_AI_DEADLINE_MS) || (onHeroku ? 25_000 : undefined),
    dataDir,
    // Assistant du Labo paris : réponse ouverte (recherche Google pouvant dépasser les 30 s du routeur)
    bettingKeepAlive: onHeroku || flag('SCOUTVISION_AI_KEEPALIVE', false),
  })),
  httpsRedirect: flag('SCOUTVISION_HTTPS_REDIRECT', trustProxy),
  dataReady: () => dataInstalled(dataDir),
  readiness: () => readinessReport({ dataReady: () => dataInstalled(dataDir), database: databaseStatus, databaseRequired: saas.databaseRequired }),
  onError: error => monitor.captureException(error),
  ...(site ? { site } : {}),
});

const server = createServer((req, res) => { void handler(req, res); });
server.headersTimeout = 30_000;
server.requestTimeout = 120_000;
server.listen(port, '0.0.0.0', () => {
  console.log(`Pages publiques : ${site ? `servies, indexation ${siteIndexingFrom(env) ? 'ouverte' : 'fermée'}, contact ${contactEmailFrom(env.TESSERA_CONTACT_EMAIL) ? 'publié' : 'absent'}, mesure d'audience ${siteAnalytics.settings ? `active (${siteAnalytics.settings.provider})` : 'désactivée'}` : 'absentes du build'}.`);
  console.log(`ScoutVision en écoute sur le port ${port} (cookies ${secureCookies ? 'sécurisés' : 'non sécurisés'}, proxy ${trustProxy ? 'de confiance' : 'ignoré'}, compte pro ${auth?.pro ? 'configuré' : 'absent'}).`);
  console.log(`Authentification : mode ${saas.auth.mode}${saas.auth.mode !== 'legacy' ? `, inscription ${saas.auth.supabase?.signupOpen ? 'ouverte' : 'fermée'}` : ''}${auth ? '' : ', comptes historiques absents'}.`);
  console.log(`Offres : ${entitlements
    ? `appliquées aux comptes clients (enforce) ; droits de données confirmés : ${saas.entitlements.dataRights.join(', ') || 'aucun (valeurs de marché, contrats et Recrutement retenus pour les comptes clients)'}`
    : 'non appliquées (off)'}.`);
  console.log(`Facturation : ${billing && billingConfig
    ? `Stripe en mode essai (aucun encaissement réel) ; comptes autorisés à souscrire : ${billingConfig.testAccounts.length}`
    : saas.billing.status === 'misconfigured' ? 'désactivée (réglage incomplet, voir l\'avertissement)' : 'désactivée (off)'}.`);
  if (!env.ANTHROPIC_API_KEY && !env.GEMINI_API_KEY) console.warn('ANTHROPIC_API_KEY et GEMINI_API_KEY absentes : les fonctions IA répondront « non configuré ».');
  else console.log(`Fonctions IA : ${env.ANTHROPIC_API_KEY ? `Claude (${env.CLAUDE_MODEL || 'claude-opus-5-5'})${env.GEMINI_API_KEY ? ', Gemini en secours' : ''}` : 'Gemini'}.`);
  console.log(`Environnement ${saas.environment}${saas.release ? `, version ${saas.release.slice(0, 12)}` : ''} ; base SaaS ${database ? `configurée (pool ${saas.database.status === 'configured' ? saas.database.config.poolMax : 0}, TLS ${saas.database.status === 'configured' ? saas.database.config.ssl : '-'}${saas.databaseRequired ? ', exigée' : ', facultative'})` : saas.database.status === 'misconfigured' ? 'mal configurée (désactivée)' : 'absente'} ; suivi des erreurs ${monitor.enabled ? 'actif' : 'inactif'}.`);
  probe?.start();
});

// Données privées : téléchargées au démarrage puis vérifiées à intervalle régulier
const token = env.PITCHAPI_DATA_TOKEN?.trim();
if (token) {
  let running = false;   // jamais deux téléchargements en même temps
  const refresh = async () => {
    if (running) return;
    running = true;
    try {
      const result = await syncData({ token, dataDir, repo: env.SCOUTVISION_DATA_REPO || undefined });
      if (result.status === 'failed') console.error(`Données non mises à jour : ${result.message}${dataInstalled(dataDir) ? ' (les données déjà installées restent servies)' : ''}.`);
      else if (result.status === 'current') console.log(`Données à jour (${result.updatedAt}).`);
    } finally {
      running = false;
    }
  };
  // Premier téléchargement : nouvel essai 30 s, 1, 2, 4… jusqu'à 15 min tant qu'aucune donnée n'est installée
  const firstInstall = async (delay = 30_000) => {
    await refresh();
    if (!dataInstalled(dataDir)) setTimeout(() => { void firstInstall(Math.min(delay * 2, 15 * 60_000)); }, delay).unref();
  };
  void firstInstall();
  // Entre 1 heure et 7 jours (au-delà, setInterval déborderait et tournerait en boucle)
  const hours = Math.min(Math.max(Number(env.SCOUTVISION_DATA_REFRESH_HOURS) || 6, 1), 24 * 7);
  setInterval(() => { void refresh(); }, hours * 3600_000).unref();
} else if (!dataInstalled(dataDir)) {
  console.warn(`Aucune donnée dans ${dataDir} et PITCHAPI_DATA_TOKEN absente : /data répondra 503.`);
}

// Facturation : rapprochement périodique des abonnements dont la période est échue sans événement reçu
if (billing) {
  const reconcile = () => { void billing.reconcile('stale').then(r => { if (r.checked > 0) console.log(`Facturation : rapprochement de ${r.checked} client(s), ${r.failed} échec(s).`); }); };
  setTimeout(reconcile, 2 * 60_000).unref();
  setInterval(reconcile, 3600_000).unref();
}

// Arrêt (SIGTERM d'Heroku, 30 s de grâce) : plus de nouvelles connexions, sonde arrêtée, pool fermé,
// événements de suivi envoyés ; sortie forcée au bout de 10 s
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  probe?.stop();
  setTimeout(() => process.exit(0), 10_000).unref();
  server.close(() => {
    void Promise.allSettled([database?.close(5), monitor.flush(2000)]).then(() => process.exit(0));
  });
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

// Exception non interceptée (y compris un rejet de promesse non traité, converti par Node) : même issue
// qu'avant (trace dans le journal, arrêt, redémarrage par Heroku), après transmission au suivi des erreurs
process.on('uncaughtException', error => {
  console.error(formatLog('error', 'process.uncaught_exception', errorFields(error)));
  monitor.captureException(error, { fatal: 'true' });
  void monitor.flush(2000).finally(() => process.exit(1));
});
