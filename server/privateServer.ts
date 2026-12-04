/**
 * ScoutVision - garde d'accès central (production, `vite preview`, `vite dev`)
 *
 * Un seul middleware (signature connect : req, res, next) décide de tout accès :
 * - publics : /login, les fichiers strictement nécessaires à la page de connexion (lus dans le
 *   manifeste du build), /logo.svg, /healthz (vivacité), /readyz (disponibilité), /api/auth/* ;
 * - tout le reste exige une session valide : l'application (/ et ses bundles), /data/* (données
 *   PitchAPI privées, servies hors de dist/), /cdn/* (proxy d'images limité aux photos et logos),
 *   /api/* (rapports Gemini et futurs endpoints privés).
 * Sans session : 302 vers /login (ou /compte/connexion en mode Supabase) pour une navigation, 401 pour tout le
 * reste, jamais le contenu.
 * Identité (une seule par requête, jamais mélangée) : comptes historiques en mode `legacy` et `supabase_test`,
 * Supabase Auth en mode `supabase` (server/account/service.ts). Tout rôle autre que propriétaire : 403 sur les
 * ressources réservées au propriétaire (Pronostics, Labo paris, Laboratoire : `forbiddenForRole`) et 20 appels IA
 * par jour au plus (`AiQuota`). Compte Supabase sans accès (en attente, non confirmé, suspendu) : pages du compte seulement.
 * Offres (option `entitlements`, comptes Supabase en mode supabase) : chaque fichier de /data et chaque appel IA d'un
 * compte client passe par les droits de son offre (server/entitlements) : liste blanche de jeux de données, fichiers
 * filtrés, quota IA réservé en base avant l'appel. Le propriétaire n'est jamais restreint.
 * Mutations (POST) : origine vérifiée en plus du cookie SameSite=Lax.
 * En-têtes de sécurité sur toutes les réponses ; CSP stricte hors développement.
 */

import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createGzip } from 'node:zlib';
import {
  AuthConfig, LoginLimiter, RevocationList, Role, SessionPayload, authenticate, clearSessionCookie, createDeviceToken, createSessionToken,
  deviceCookie, deviceCookieName, readCookie, sessionCookie, sessionCookieName, verifyDeviceToken, verifySessionToken,
} from './auth';
import { readBody } from './scoutReportPlugin';
import { appendSetCookie } from './account/service';
import { clientIp } from './clientIp';
import { ReadinessReport, readinessReport } from './readiness';
import type { AuthMode } from './config';
import { ACCOUNT_API_PREFIX, ACCOUNT_LOGIN_PAGE, ACCOUNT_PAGES_PREFIX, CONFIRM_PATH, type AccountService, storageNamespaceFor } from './account/service';
import { AI_ENDPOINT_FEATURES, FEATURES, PLANS, allows, upgradeTarget, type Entitlements } from './entitlements/plans';
import type { AiReservation, EntitlementService } from './entitlements/service';
import type { DenyReason, GeneratedFile } from './entitlements/datasets';
import { BILLING_API_PREFIX, BILLING_WEBHOOK_PATH, type BillingService } from './billing/service';
import type { SiteService } from './site/service';
import { SOCIAL_IMAGE_PATH } from './site/seo';
import { REQUEST_ID_HEADER, formatLog, requestIdFor } from './log';

export { clientIp };

export type ServerMode = 'production' | 'preview' | 'dev';
type Next = (err?: unknown) => void;
export type Middleware = (req: IncomingMessage, res: ServerResponse, next: Next) => unknown;

export interface PrivateServerOptions {
  mode: ServerMode;
  /** Comptes historiques ; null : mode local ouvert (dev / preview sans variables, mode legacy seulement) */
  auth: AuthConfig | null;
  /** Mode d'authentification (serveur seul) ; legacy par défaut */
  authMode?: AuthMode;
  /** Comptes Supabase Auth (modes supabase_test et supabase) */
  accounts?: AccountService;
  /** Dossier du build client (production : fichiers servis ici ; preview / dev : Vite les sert) */
  distDir?: string;
  /** Dossier des données privées (public/data par défaut), hors de dist/ */
  dataDir: string;
  /** Cookie Secure + préfixe __Host- (production en HTTPS) */
  secureCookies: boolean;
  /** Derrière le proxy de l'hébergeur : X-Forwarded-Proto / X-Forwarded-For lus */
  trustProxy: boolean;
  /** Origines publiques acceptées pour les mutations, en plus de l'hôte de la requête */
  allowedOrigins?: string[];
  /** Strict-Transport-Security (seulement quand HTTPS est garanti) */
  hsts: boolean;
  /**
   * Derrière le proxy de l'hébergeur : requête arrivée en HTTP (X-Forwarded-Proto: http) redirigée
   * vers HTTPS (GET / HEAD) ou refusée (autres méthodes). Heroku accepte HTTP sur *.herokuapp.com ;
   * sans cette redirection, le cookie Secure ne serait jamais enregistré.
   */
  httpsRedirect?: boolean;
  /** Middleware des endpoints privés (rapport Gemini, IA ancrée), placé derrière le garde */
  api?: Middleware;
  /** Proxy /cdn : 'proxy' (serveur de production / preview) ou 'next' (proxy de Vite en dev) */
  cdn: 'proxy' | 'next';
  fetchImpl?: typeof fetch;
  limiter?: LoginLimiter;
  revoked?: RevocationList;
  /** Données prêtes (téléchargement initial terminé) */
  dataReady?: () => boolean;
  log?: (message: string) => void;
  /** Horloge (tests) */
  now?: () => number;
  /** Limite IA du compte pro (20 appels par jour par défaut) */
  aiQuota?: AiQuota;
  /**
   * Offres et quotas (TESSERA_ENTITLEMENTS=enforce) : droits appliqués aux comptes Supabase en mode supabase.
   * Absent : aucune restriction par offre (comportement historique, limite IA en mémoire).
   */
  entitlements?: EntitlementService;
  /**
   * Facturation (TESSERA_BILLING=test) : souscription, portail et webhook Stripe, comptes Supabase en mode supabase
   * seulement. Absente : aucune route de facturation (404), aucun appel à Stripe.
   */
  billing?: Pick<BillingService, 'handle' | 'handleWebhook'>;
  /** Disponibilité (/readyz) ; par défaut : données installées, base SaaS non configurée */
  readiness?: () => ReadinessReport;
  /** Erreur inattendue du serveur (500), transmise au suivi des erreurs ; ne doit jamais lever */
  onError?: (error: unknown) => void;
  /**
   * Pages publiques (server/site) : /features, /pricing, /help… servies à tous, accueil (/) servi aux visiteurs sans
   * session, robots.txt et sitemap.xml. Absent : comportement historique (toute navigation anonyme mène à la connexion).
   */
  site?: SiteService;
}

const JSON_TYPE = 'application/json; charset=utf-8';
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': JSON_TYPE, '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt']);

/** Chemins publics toujours accessibles (avec la page de connexion et ses fichiers) */
const PUBLIC_PATHS = new Set(['/logo.svg', '/favicon.ico', '/healthz', SOCIAL_IMAGE_PATH]);
export const LOGIN_PATH = '/login';
export const CDN_PATTERN = /^\/cdn\/images\/(players|teams)\/[A-Za-z0-9_-]{1,80}\.webp$/;
const CDN_ORIGIN = 'https://cdn.pitchapi.dev';
/** Dossiers du projet que `vite dev` servirait par leur chemin : refusés sans session */
/**
 * `vite dev` sans session : seuls passent à Vite le client de Vite et les sources de la page de
 * connexion (code public du dépôt). Tout autre fichier du projet (données, captures, exports,
 * fichiers locaux non suivis) est refusé : liste blanche, jamais liste noire.
 */
const DEV_PUBLIC_EXACT = new Set(['/@vite/client', '/@vite/env', '/@react-refresh', '/login.tsx', '/site.ts', '/types.ts']);
const DEV_PUBLIC_PATTERN = /^\/(?:node_modules\/\.vite\/deps\/[A-Za-z0-9_.@-]+\.(?:js|mjs|css|map)|node_modules\/vite\/dist\/client\/[A-Za-z0-9_.-]+\.m?js|(?:components|services|styles|utils|theme|types|hooks)\/[A-Za-z0-9_\/-]+\.(?:tsx?|jsx?|mjs|css|json))$/;
export const devPublicPath = (p: string) => DEV_PUBLIC_EXACT.has(p) || DEV_PUBLIC_PATTERN.test(p);
const CDN_MAX_BYTES = 2 * 1024 * 1024;

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  // Styles en ligne : attributs style de React et des graphiques. Polices servies par l'application (styles/fonts) :
  // plus aucune origine tierce pour les styles ni les polices
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  // Drapeaux publics (codes pays) : flagcdn.com
  "img-src 'self' data: blob: https://flagcdn.com",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

// ============================================
// COMPTE PRO : PAGE PRONOSTICS INTERDITE, IA LIMITÉE
// ============================================

/** Rôle vu par le garde : propriétaire, compte pro historique, membre (compte Supabase actif) */
export type GateRole = Role | 'member';

/** Ressource réservée au propriétaire : Pronostics et Labo paris (prévisions, replays, marché, suggestions, IA du Labo), Laboratoire */
export function ownerOnlyPath(p: string): boolean {
  const lower = p.toLowerCase();
  return lower.includes('/data/forecast') || lower.includes('/data/lab') || lower.startsWith('/api/ai/betting');
}

/**
 * Ressource refusée à ce rôle : tout rôle autre que propriétaire est refusé sur les ressources du propriétaire
 * (règle large et insensible à la casse, y compris /public/… ou /@fs/… servis par Vite en développement).
 * `undefined` : mode local ouvert (aucune authentification configurée, dev uniquement). Appliquée au chemin décodé
 * et normalisé, avant tout autre traitement.
 */
export function forbiddenForRole(role: GateRole | undefined, p: string): boolean {
  if (role === undefined || role === 'owner') return false;
  return ownerOnlyPath(p);
}

/** Identité d'une requête vue par le garde */
export interface GateIdentity {
  provider: 'legacy' | 'supabase';
  /** Identifiant stable (nom du compte historique, uuid Supabase) */
  id: string;
  /** Nom affiché */
  name: string;
  role: GateRole;
  /** Accès à l'application football ; faux : pages du compte seulement */
  appAccess: boolean;
  /** Espace de stockage local du navigateur ('' : propriétaire historique, données existantes) */
  storageNamespace: string;
  /** Adresse e-mail vérifiée (comptes Supabase) ; jamais remise par /api/auth/session */
  email?: string;
}

/** Chemin brut ramené à sa forme canonique (décodé, « . » et « .. » résolus, barres doubles fusionnées) ; null s'il est illisible */
export function canonicalPath(rawUrl: string | undefined): string | null {
  const raw = (rawUrl ?? '/').split('?')[0].split('#')[0] || '/';
  let decoded: string;
  try { decoded = decodeURIComponent(raw); } catch { return null; }
  return path.posix.normalize(decoded.replace(/\\/g, '/').replace(/\0/g, '')).replace(/\/{2,}/g, '/');
}

/** Fonctions IA (rapports et IA ancrée) : comptées dans la limite du compte pro */
const isAiCall = (p: string) => p === '/api/scout-report' || p.startsWith('/api/ai/');
export const PRO_AI_DAILY_LIMIT = 20;

/** Appels IA par compte et par jour (heure de Paris), en mémoire : remis à zéro au redémarrage */
export class AiQuota {
  private counts = new Map<string, { day: string; count: number }>();
  constructor(private limit = PRO_AI_DAILY_LIMIT) {}
  private static day(now: number) { return new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(now); }
  /** Prend un appel ; false si la limite du jour est atteinte */
  take(user: string, now = Date.now()): boolean {
    const day = AiQuota.day(now);
    const e = this.counts.get(user);
    if (!e || e.day !== day) { this.counts.set(user, { day, count: 1 }); return true; }
    if (e.count >= this.limit) return false;
    e.count++;
    return true;
  }
}

// ============================================
// OUTILS HTTP
// ============================================

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', JSON_TYPE);
  res.setHeader('Cache-Control', 'no-store');
  Object.entries(headers).forEach(([k, v]) => res.setHeader(k, v));
  res.end(JSON.stringify(body));
}

function sendText(res: ServerResponse, status: number, text: string) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(text);
}

function redirect(res: ServerResponse, location: string) {
  res.statusCode = 302;
  res.setHeader('Location', location);
  res.setHeader('Cache-Control', 'no-store');
  res.end();
}

/**
 * Hôte local (vite dev / vite preview) : localhost, *.localhost, 127.0.0.1, [::1]. Toute autre valeur
 * de Host est refusée hors production (protection contre le rebond DNS, comme allowedHosts de Vite,
 * que le garde précède dans la chaîne des middlewares).
 */
export function isLoopbackHost(host: string | undefined): boolean {
  const name = String(host ?? '').toLowerCase().replace(/:\d{1,5}$/, '');
  return name === 'localhost' || name.endsWith('.localhost') || name === '127.0.0.1' || name === '[::1]';
}

/** Chemin décodé de l'URL ; null s'il est invalide (encodage, octet nul) */
export function requestPath(req: IncomingMessage): string | null {
  const raw = (req.url ?? '/').split('?')[0].split('#')[0] || '/';
  try {
    const decoded = decodeURIComponent(raw);
    if (decoded.includes('\0') || decoded.includes('\\') || !decoded.startsWith('/')) return null;
    // Segments « . » et « .. » refusés (jamais normalisés) : aucun chemin détourné n'est réinterprété
    if (decoded.split('/').some(seg => seg === '.' || seg === '..')) return null;
    return decoded.replace(/\/{2,}/g, '/');
  } catch { return null; }
}

/**
 * Destination de retour après connexion : chemin interne uniquement. Tout caractère de contrôle,
 * espace ou barre oblique inverse est refusé (le navigateur retire tabulations et retours à la
 * ligne d'une URL : « /\t/site » deviendrait « //site ») ; la valeur est résolue et doit rester
 * sur la même origine.
 */
export function safeNext(value: string | null | undefined): string {
  if (!value || value.length > 512 || /[\x00-\x20\x7f\\]/.test(value) || !value.startsWith('/') || value.startsWith('//')) return '/';
  // Segments « . » / « .. », même encodés : « /.//site » deviendrait « //site » une fois normalisé
  let decoded = value;
  try { decoded = decodeURIComponent(value.split('?')[0]); } catch { return '/'; }
  if (/(^|\/)\.{1,2}(\/|$)/.test(decoded) || decoded.startsWith('//')) return '/';
  const base = 'http://scoutvision.invalid';
  let url: URL;
  try { url = new URL(value, base); } catch { return '/'; }
  const p = url.pathname;
  if (url.origin !== base || p.startsWith('//')) return '/';
  if (p === LOGIN_PATH || p.startsWith('/api/') || p.startsWith('/data/') || p.startsWith('/cdn/')) return '/';
  const result = `${p}${url.search}`;
  try { if (new URL(result, base).origin !== base) return '/'; } catch { return '/'; }
  return result;
}

export function requestOrigin(req: IncomingMessage, opts: Pick<PrivateServerOptions, 'trustProxy'>): string | null {
  const host = String(req.headers.host ?? '');
  if (!/^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host)) return null;
  const forwarded = opts.trustProxy ? String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() : '';
  const socketProto = (req.socket as { encrypted?: boolean } | undefined)?.encrypted ? 'https' : 'http';
  const proto = forwarded === 'https' || forwarded === 'http' ? forwarded : socketProto;
  return `${proto}://${host}`;
}

/**
 * Mutation d'origine attendue : Origin (ou à défaut Referer) égal à l'origine du site, et
 * Sec-Fetch-Site différent de cross-site. Sans aucun de ces en-têtes, la requête est refusée.
 */
export function sameOriginRequest(req: IncomingMessage, opts: Pick<PrivateServerOptions, 'trustProxy' | 'allowedOrigins'>): boolean {
  if (String(req.headers['sec-fetch-site'] ?? '') === 'cross-site') return false;
  const expected = new Set([requestOrigin(req, opts), ...(opts.allowedOrigins ?? [])].filter((o): o is string => !!o));
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin !== 'null') return expected.has(origin);
  const referer = req.headers.referer;
  if (typeof referer === 'string') {
    try { return expected.has(new URL(referer).origin); } catch { return false; }
  }
  return false;
}

function setSecurityHeaders(req: IncomingMessage, res: ServerResponse, opts: PrivateServerOptions) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  // En développement, Vite injecte des scripts en ligne (rechargement à chaud) : CSP hors dev seulement
  if (opts.mode !== 'dev') res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  const proto = opts.trustProxy ? String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() : '';
  if (opts.hsts && (proto === 'https' || (!opts.trustProxy && opts.secureCookies))) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

/** Fichier sous `root` pour un chemin d'URL ; null s'il sort du dossier ou vise un fichier caché */
export function resolveUnder(root: string, urlPath: string): string | null {
  const segments = urlPath.split('/').filter(Boolean);
  if (segments.some(s => s.startsWith('.') || s === '..')) return null;
  const base = path.resolve(root);
  const file = path.resolve(base, ...segments);
  return file === base || file.startsWith(base + path.sep) ? file : null;
}

/** Envoi d'un fichier avec ETag, 304, HEAD et gzip pour les formats texte */
function serveFile(req: IncomingMessage, res: ServerResponse, file: string, cacheControl: string): boolean {
  let stat;
  try { stat = statSync(file); } catch { return false; }
  if (!stat.isFile()) return false;
  const ext = path.extname(file).toLowerCase();
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  res.setHeader('Content-Type', CONTENT_TYPES[ext] ?? 'application/octet-stream');
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('ETag', etag);
  res.setHeader('Vary', 'Accept-Encoding, Cookie');
  if (req.headers['if-none-match'] === etag) { res.statusCode = 304; res.end(); return true; }
  const gzip = COMPRESSIBLE.has(ext) && stat.size > 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
  res.statusCode = 200;
  if (gzip) res.setHeader('Content-Encoding', 'gzip');
  else res.setHeader('Content-Length', String(stat.size));
  if (req.method === 'HEAD') { res.end(); return true; }
  const stream = createReadStream(file);
  stream.on('error', () => res.destroy());
  if (gzip) stream.pipe(createGzip({ level: 6 })).pipe(res);
  else stream.pipe(res);
  return true;
}

/** Envoi d'un fichier généré en mémoire (données filtrées pour une offre) : ETag, 304, HEAD et gzip */
function serveGenerated(req: IncomingMessage, res: ServerResponse, file: GeneratedFile, cacheControl: string) {
  res.setHeader('Content-Type', JSON_TYPE);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('ETag', file.etag);
  res.setHeader('Vary', 'Accept-Encoding, Cookie');
  if (req.headers['if-none-match'] === file.etag) { res.statusCode = 304; res.end(); return; }
  const gzip = file.body.length > 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
  const out = gzip ? file.gzip : file.body;
  res.statusCode = 200;
  if (gzip) res.setHeader('Content-Encoding', 'gzip');
  res.setHeader('Content-Length', String(out.length));
  res.end(req.method === 'HEAD' ? undefined : out);
}

/** Pages publiques du build : connexion et comptes (login.html), site (site.html) */
export const PUBLIC_ENTRIES = ['login.html', 'site.html'] as const;

/** Fichiers publics des pages publiques, lus dans le manifeste du build (entrées login.html et site.html) */
export function publicAssetsFromManifest(distDir: string, entries: readonly string[] = PUBLIC_ENTRIES): Set<string> {
  const out = new Set<string>();
  const manifestPath = path.join(distDir, '.vite', 'manifest.json');
  if (!existsSync(manifestPath)) return out;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, { file: string; css?: string[]; assets?: string[]; imports?: string[]; src?: string; isEntry?: boolean }>;
  const visit = (key: string) => {
    const chunk = manifest[key];
    if (!chunk || out.has(`/${chunk.file}`)) return;
    out.add(`/${chunk.file}`);
    chunk.css?.forEach(f => out.add(`/${f}`));
    chunk.assets?.forEach(f => out.add(`/${f}`));
    chunk.imports?.forEach(visit);
  };
  Object.entries(manifest).forEach(([key, chunk]) => { if (chunk.isEntry && (entries.includes(chunk.src ?? '') || entries.includes(key))) visit(key); });
  return out;
}

const isNavigation = (req: IncomingMessage, p: string) =>
  (req.method === 'GET' || req.method === 'HEAD')
  && (String(req.headers.accept ?? '').includes('text/html') || p === '/' || p === '/index.html' || path.extname(p) === '');

// ============================================
// MIDDLEWARE
// ============================================

export function createPrivateServer(opts: PrivateServerOptions) {
  const limiter = opts.limiter ?? new LoginLimiter();
  const revoked = opts.revoked ?? new RevocationList();
  const log = opts.log ?? (m => console.warn(m));
  const fetchImpl = opts.fetchImpl ?? fetch;
  const publicAssets = opts.distDir && opts.mode !== 'dev' ? publicAssetsFromManifest(opts.distDir, opts.site ? PUBLIC_ENTRIES : ['login.html']) : new Set<string>();
  const site = opts.site;
  const cookieName = sessionCookieName(opts.secureCookies);
  const clock = opts.now ?? (() => Date.now());
  const aiQuota = opts.aiQuota ?? new AiQuota();
  const readiness = opts.readiness
    ?? (() => readinessReport({ dataReady: opts.dataReady ?? (() => true), database: () => 'disabled', databaseRequired: false }));

  const authMode: AuthMode = opts.authMode ?? 'legacy';
  if (authMode !== 'legacy' && !opts.accounts) throw new Error(`Mode ${authMode} sans service de comptes.`);
  /** Mode local ouvert : aucun compte configuré, mode legacy seulement (jamais en mode Supabase) */
  const openMode = authMode === 'legacy' && !opts.auth;
  const supabaseGate = authMode === 'supabase';
  /** Offres appliquées : comptes Supabase seulement (les comptes historiques gardent leurs règles) */
  const entitlements = supabaseGate ? opts.entitlements : undefined;
  /** Facturation : comptes Supabase seulement */
  const billing = supabaseGate ? opts.billing : undefined;
  const subjectOf = (i: GateIdentity) => ({ userId: i.id, owner: i.role === 'owner' });
  const DENIAL: Record<DenyReason, (e: Entitlements, label: string) => string> = {
    feature: (e, label) => `« ${label} » n'est pas inclus dans l'offre ${e.label}.`,
    season: e => `Cette saison n'est pas incluse dans l'offre ${e.label}.`,
    competition: e => `Cette compétition n'est pas incluse dans l'offre ${e.label}.`,
    unknown_dataset: () => 'Ressource non disponible pour ce compte.',
  };
  /** Refus lié à l'offre : 403 avec un code stable, l'offre du compte et l'offre qui lèverait le refus */
  const planDenied = (res: ServerResponse, e: Entitlements, reason: DenyReason, feature: keyof typeof FEATURES | null) => {
    const target = upgradeTarget(e);
    // Fonction retenue faute de droit de données confirmé : aucune offre ne l'ouvre, on ne propose pas de montée en gamme
    const pending = !!feature && (e.pending as readonly string[]).includes(feature);
    return sendJson(res, 403, {
      error: pending ? `« ${FEATURES[feature].label} » n'est pas disponible pour le moment.` : DENIAL[reason](e, feature ? FEATURES[feature].label : ''),
      code: pending || reason === 'unknown_dataset' ? 'not_available' : 'plan_required',
      ...(feature ? { feature } : {}), plan: e.plan, upgrade: !pending && target ? PLANS[target].label : null,
    });
  };

  const session = (req: IncomingMessage): SessionPayload | null =>
    opts.auth ? verifySessionToken(opts.auth, readCookie(req.headers.cookie, cookieName), revoked, clock()) : null;
  const forbidden = (res: ServerResponse) => sendJson(res, 403, { error: 'Accès réservé.' });

  const legacyIdentity = (s: SessionPayload): GateIdentity => ({
    provider: 'legacy', id: s.u, name: s.u, role: s.r ?? 'owner', appAccess: true,
    // Propriétaire historique : stockage existant du navigateur, inchangé ; autre compte : espace séparé
    storageNamespace: (s.r ?? 'owner') === 'owner' ? '' : storageNamespaceFor('legacy', s.u),
  });

  /** Identité de la requête pour l'application : comptes historiques, ou Supabase Auth en mode supabase */
  async function identity(req: IncomingMessage, res: ServerResponse): Promise<GateIdentity | null> {
    if (supabaseGate) {
      const a = await opts.accounts!.identify(req, res);
      return a ? {
        provider: 'supabase', id: a.userId, name: a.displayName || a.email, role: a.owner ? 'owner' : 'member',
        appAccess: a.appAccess, storageNamespace: storageNamespaceFor('supabase', a.userId), email: a.email,
      } : null;
    }
    const s = session(req);
    return s ? legacyIdentity(s) : null;
  }
  const describe = (i: GateIdentity) => ({ authenticated: true, user: i.name, role: i.role, provider: i.provider, appAccess: i.appAccess, storageNamespace: i.storageNamespace });
  const loginPath = supabaseGate ? ACCOUNT_LOGIN_PAGE : LOGIN_PATH;

  // ----- /api/auth/* -----
  async function authRoute(req: IncomingMessage, res: ServerResponse, p: string) {
    if (p === '/api/auth/session') {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET'); return sendJson(res, 405, { error: 'Méthode non autorisée.' }); }
      if (openMode) return sendJson(res, 200, { authenticated: true, user: null, open: true, storageNamespace: '' });
      const i = await identity(req, res);
      // Sans session : 200 { authenticated: false } (état, pas une erreur ; aucune information de plus)
      if (!i) return sendJson(res, 200, { authenticated: false });
      if (!entitlements || i.provider !== 'supabase' || !i.appAccess) return sendJson(res, 200, describe(i));
      // Offres appliquées : droits du compte calculés par le serveur ; illisibles (base en panne) : null, le navigateur réessaie
      let summary = null;
      try { summary = await entitlements.summary(subjectOf(i), await entitlements.resolve(subjectOf(i))); } catch { /* résumé absent */ }
      return sendJson(res, 200, { ...describe(i), entitlementsEnforced: true, entitlements: summary });
    }
    if (p === '/api/auth/login' || p === '/api/auth/logout') {
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return sendJson(res, 405, { error: 'Méthode non autorisée.' }); }
      if (!sameOriginRequest(req, opts)) return sendJson(res, 403, { error: 'Origine de la requête refusée.' });
      // Mode Supabase : déconnexion du compte Supabase ; connexion par identifiant historique désactivée
      if (supabaseGate && p === '/api/auth/logout') {
        appendSetCookie(res, [clearSessionCookie(opts.secureCookies)]);
        await opts.accounts!.handle(req, res, `${ACCOUNT_API_PREFIX}logout`);
        return;
      }
      if (supabaseGate) return sendJson(res, 410, { error: 'Connexion par identifiant désactivée : utilisez la connexion par e-mail.', login: ACCOUNT_LOGIN_PAGE });
      if (p === '/api/auth/logout') {
        const s = session(req);
        if (s) revoked.revoke(s.jti, s.exp);
        res.setHeader('Set-Cookie', clearSessionCookie(opts.secureCookies));
        return sendJson(res, 200, { authenticated: false });
      }
      if (!opts.auth) return sendJson(res, 404, { error: 'Authentification non configurée.' });
      if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) return sendJson(res, 415, { error: 'Content-Type application/json attendu.' });
      let body: unknown;
      try { body = JSON.parse(await readBody(req, 4096)); } catch { return sendJson(res, 400, { error: 'Requête invalide.' }); }
      const { username, password } = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
      if (typeof username !== 'string' || typeof password !== 'string' || username.length > 128 || password.length > 1024) {
        return sendJson(res, 400, { error: 'Requête invalide.' });
      }
      // Tentative réservée de façon synchrone, avant le calcul du hash (pas de contournement par rafale)
      const ip = clientIp(req, opts.trustProxy);
      const device = verifyDeviceToken(opts.auth, readCookie(req.headers.cookie, deviceCookieName(opts.secureCookies)));
      const slot = limiter.reserve(ip, clock(), device);
      if ('retryAfter' in slot) return sendJson(res, 429, { error: 'Trop de tentatives. Réessayez plus tard.', retryAfter: slot.retryAfter }, { 'Retry-After': String(slot.retryAfter) });
      let account = null;
      try {
        if (slot.ok && slot.slow) await new Promise(resolve => setTimeout(resolve, 1000));
        account = await authenticate(opts.auth, username, password);
      } finally {
        limiter.release(ip, account !== null, slot.ok && slot.trusted, device);
      }
      if (!account) return sendJson(res, 401, { error: 'Identifiants incorrects.' });
      const { token, payload } = createSessionToken(opts.auth, clock(), undefined, account);
      res.setHeader('Set-Cookie', [sessionCookie(token, opts.secureCookies, account.sessionTtlMs), deviceCookie(createDeviceToken(opts.auth, clock(), account), opts.secureCookies)]);
      return sendJson(res, 200, { authenticated: true, user: payload.u, role: payload.r });
    }
    return sendJson(res, 404, { error: 'Introuvable.' });
  }

  /** Page publique de connexion et des comptes (bundle login.html, sans code ni donnée de l'application) */
  function authPage(req: IncomingMessage, res: ServerResponse, next: Next) {
    res.setHeader('Cache-Control', 'no-store');
    if (opts.mode === 'production') return distFile(req, res, '/login.html') || sendText(res, 500, 'Page de connexion absente du build.');
    req.url = `/login.html${(req.url ?? '').includes('?') ? `?${(req.url ?? '').split('?')[1]}` : ''}`;
    return next();
  }

  // ----- /cdn/* : proxy restreint aux photos et logos PitchAPI -----
  async function cdnProxy(req: IncomingMessage, res: ServerResponse, p: string) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET'); return sendText(res, 405, 'Méthode non autorisée.'); }
    if (!CDN_PATTERN.test(p)) return sendText(res, 404, 'Introuvable.');
    let upstream: Response;
    try {
      upstream = await fetchImpl(`${CDN_ORIGIN}${p.slice('/cdn'.length)}`, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
    } catch { return sendText(res, 502, 'Image indisponible.'); }
    const type = upstream.headers.get('content-type') ?? '';
    if (!upstream.ok || !type.startsWith('image/')) return sendText(res, upstream.status === 404 ? 404 : 502, 'Image indisponible.');
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > CDN_MAX_BYTES) return sendText(res, 502, 'Image indisponible.');
    res.statusCode = 200;
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Cache-Control', 'private, max-age=604800');
    res.end(req.method === 'HEAD' ? undefined : buf);
  }

  // ----- /data/* : fichiers JSON du dossier de données privé -----
  function dataFile(req: IncomingMessage, res: ServerResponse, p: string) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET'); return sendText(res, 405, 'Méthode non autorisée.'); }
    if (opts.dataReady && !opts.dataReady()) return sendJson(res, 503, { error: 'Données en cours de chargement. Réessayez dans un instant.' }, { 'Retry-After': '10' });
    const file = path.extname(p) === '.json' ? resolveUnder(opts.dataDir, p.slice('/data'.length)) : null;
    if (!file || !serveFile(req, res, file, 'private, no-cache')) sendJson(res, 404, { error: 'Introuvable.' });
  }

  /** /data/* d'un compte client soumis à une offre : liste blanche, périmètre de l'offre, fichiers filtrés */
  async function entitledDataFile(req: IncomingMessage, res: ServerResponse, p: string, e: Entitlements) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET'); return sendText(res, 405, 'Méthode non autorisée.'); }
    if (opts.dataReady && !opts.dataReady()) return sendJson(res, 503, { error: 'Données en cours de chargement. Réessayez dans un instant.' }, { 'Retry-After': '10' });
    const decision = await entitlements!.datasets.decide(e, p);
    if (decision.kind === 'denied') return planDenied(res, e, decision.reason, decision.feature);
    if (decision.kind === 'static') return dataFile(req, res, p);
    const file = await decision.file();
    if (!file) return sendJson(res, 404, { error: 'Introuvable.' });
    return serveGenerated(req, res, file, 'private, no-cache');
  }

  function distFile(req: IncomingMessage, res: ServerResponse, p: string): boolean {
    if (!opts.distDir) return false;
    const file = resolveUnder(opts.distDir, p);
    if (!file) return false;
    const cache = p.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : path.extname(p) === '.html' ? 'no-store' : 'private, max-age=3600';
    return serveFile(req, res, file, cache);
  }

  async function handle(req: IncomingMessage, res: ServerResponse, next: Next) {
    setSecurityHeaders(req, res, opts);
    res.setHeader(REQUEST_ID_HEADER, requestIdFor(req, !!opts.trustProxy));
    if (opts.mode !== 'production' && !isLoopbackHost(req.headers.host)) return sendText(res, 403, 'Hôte non autorisé.');
    if (opts.httpsRedirect && opts.trustProxy && String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'http') {
      const host = String(req.headers.host ?? '');
      if (!/^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host)) return sendText(res, 400, 'Requête invalide.');
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 403, 'HTTPS requis.');
      res.statusCode = 301;
      const target = (req.url ?? '/').startsWith('/') ? (req.url ?? '/') : '/';
      res.setHeader('Location', `https://${host.replace(/:\d+$/, '')}${target}`);
      res.setHeader('Cache-Control', 'no-store');
      return res.end();
    }
    const p = requestPath(req);
    if (p === null) {
      // Chemin détourné (« .. » encodé ou non) : refusé à tous ; pour le compte pro, 403 s'il vise Pronostics
      const canonical = canonicalPath(req.url);
      if (canonical && !openMode) {
        const who = await identity(req, res);
        if (who && forbiddenForRole(who.role, canonical)) return forbidden(res);
      }
      return sendText(res, 400, 'Requête invalide.');
    }
    if (p === '/healthz') {
      // Vivacité seulement : aucun détail (base, données, version), jamais en cache (sendText)
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, HEAD'); return sendText(res, 405, 'Méthode non autorisée.'); }
      return sendText(res, 200, 'ok');
    }
    if (p === '/readyz') {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET'); return sendJson(res, 405, { error: 'Méthode non autorisée.' }); }
      const report = readiness();
      return sendJson(res, report.status === 'ready' ? 200 : 503, report);
    }
    if (p.startsWith('/api/auth/')) return authRoute(req, res, p);
    // Webhook Stripe : ni session ni contrôle d'origine (appel de serveur à serveur), authentifié par sa signature
    if (p === BILLING_WEBHOOK_PATH) return billing ? billing.handleWebhook(req, res) : sendJson(res, 404, { error: 'Introuvable.' });

    // Comptes Supabase (essais ou mode supabase) : API, lien des e-mails et pages publiques du compte
    const accountApi = p.startsWith(ACCOUNT_API_PREFIX) || p === CONFIRM_PATH;
    const accountPage = p === ACCOUNT_PAGES_PREFIX || p.startsWith(`${ACCOUNT_PAGES_PREFIX}/`);
    if (authMode !== 'legacy') {
      if (accountApi) { await opts.accounts!.handle(req, res, p); return; }
      if (accountPage) return authPage(req, res, next);
    } else if (accountApi) return sendJson(res, 404, { error: 'Introuvable.' });

    // Pages publiques (hors accueil) : servies à tous, avec ou sans session, sans lecture de compte
    const siteRoute = site && p !== '/' ? site.route(p) : null;
    if (site && (siteRoute || p === '/robots.txt' || p === '/sitemap.xml')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, HEAD'); return sendText(res, 405, 'Méthode non autorisée.'); }
      if (p === '/robots.txt') return site.robots(req, res);
      if (p === '/sitemap.xml') return site.sitemap(req, res);
      return site.page(req, res, siteRoute!);
    }

    const who = openMode ? null : await identity(req, res);
    const authed = openMode || !!who;
    // Ressources du propriétaire refusées à tout autre rôle, avant toute lecture de fichier, tout appel d'API et toute page servie
    if (who && forbiddenForRole(who.role, p)) return forbidden(res);

    // Page de connexion (déjà connecté : retour à l'application)
    if (p === LOGIN_PATH || p === '/login.html') {
      const nextParam = new URL(req.url ?? '/', 'http://x').searchParams.get('next');
      if (supabaseGate) return redirect(res, who ? (who.appAccess ? safeNext(nextParam) : ACCOUNT_PAGES_PREFIX) : `${ACCOUNT_LOGIN_PAGE}${nextParam ? `?next=${encodeURIComponent(safeNext(nextParam))}` : ''}`);
      if (opts.auth && who) return redirect(res, safeNext(nextParam));
      return authPage(req, res, next);
    }

    if (PUBLIC_PATHS.has(p) || publicAssets.has(p)) {
      return opts.mode === 'production' ? (distFile(req, res, p) || sendText(res, 404, 'Introuvable.')) : next();
    }

    const isApi = p.startsWith('/api/');
    const isData = p === '/data' || p.startsWith('/data/');
    const isCdn = p.startsWith('/cdn/');

    if (!authed) {
      if (isApi || isData || isCdn) return sendJson(res, 401, { error: 'Authentification requise.' });
      // Développement : client de Vite et sources de la page de connexion, avant la détection des navigations
      // (/@vite/client n'a pas d'extension) ; le paramètre de requête ne peut viser un autre fichier
      if (opts.mode === 'dev' && devPublicPath(p) && !String(req.headers.accept ?? '').includes('text/html')) return next();
      // Accueil sans session : page publique ; avec une session, l'application (même adresse, Vary: Cookie)
      if (site && p === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
        const home = site.route('/');
        if (home) return site.page(req, res, home);
      }
      if (isNavigation(req, p)) {
        const target = safeNext(req.url ?? '/');
        return redirect(res, target === '/' ? loginPath : `${loginPath}?next=${encodeURIComponent(target)}`);
      }
      return sendText(res, 401, 'Authentification requise.');
    }

    // Compte sans accès à l'application (en attente, adresse non confirmée, suspendu) : page du compte seulement
    // Exception : un compte sans accès garde la consultation et la gestion de son abonnement (il doit pouvoir résilier)
    const billingSelfService = !!billing && (p === `${BILLING_API_PREFIX}status` || p === `${BILLING_API_PREFIX}portal`);
    if (who && !who.appAccess && !billingSelfService) {
      if (isApi || isData || isCdn) return sendJson(res, 403, { error: 'Compte sans accès à l\'application.', account: ACCOUNT_PAGES_PREFIX });
      if (isNavigation(req, p)) return redirect(res, ACCOUNT_PAGES_PREFIX);
      return sendText(res, 403, 'Compte sans accès à l\'application.');
    }

    // Offres appliquées (compte Supabase) : droits du compte, lus côté serveur ; illisibles : refus, jamais d'accès par défaut
    let rights: Entitlements | null = null;
    if (entitlements && who && who.provider === 'supabase' && (isApi || isData)) {
      try { rights = await entitlements.resolve(subjectOf(who)); }
      catch { return sendJson(res, 503, { error: 'Droits du compte momentanément illisibles. Réessayez dans un instant.' }, { 'Retry-After': '10' }); }
    }

    if (isApi) {
      if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOriginRequest(req, opts)) return sendJson(res, 403, { error: 'Origine de la requête refusée.' });
      if (p.startsWith(BILLING_API_PREFIX)) {
        // Compte de la session vérifiée seulement : rien de ce qui identifie le payeur ne vient de la requête
        // Facturation désactivée : l'état dit seulement « désactivée » (la page du compte le lit à chaque affichage) ; aucune autre route
        if (!billing && p === `${BILLING_API_PREFIX}status` && (req.method === 'GET' || req.method === 'HEAD')) return sendJson(res, 200, { enabled: false });
        if (!billing || !who || who.provider !== 'supabase') return sendJson(res, 404, { error: 'Introuvable.' });
        return billing.handle(req, res, p, { userId: who.id, owner: who.role === 'owner', email: who.email ?? '', appAccess: who.appAccess, plan: rights?.plan ?? null });
      }
      const aiCall = req.method === 'POST' && isAiCall(p);
      let reservation: Extract<AiReservation, { ok: true }> | null = null;
      if (rights && who && aiCall) {
        // Appel IA : fonction de l'offre, puis une unité réservée en base avant de joindre le fournisseur
        const feature = AI_ENDPOINT_FEATURES[p];
        if (!rights.owner && (!feature || !allows(rights, feature))) return planDenied(res, rights, feature ? 'feature' : 'unknown_dataset', feature ?? null);
        let reserved: AiReservation;
        try { reserved = await entitlements!.reserveAi(subjectOf(who), rights); }
        catch { return sendJson(res, 503, { error: 'Quota d\'analyses IA momentanément illisible. Réessayez dans un instant.' }, { 'Retry-After': '10' }); }
        if (!('settle' in reserved)) {
          const retryAfter = Math.max(Math.ceil((reserved.resetsAt - clock()) / 1000), 1);
          return sendJson(res, 429, { error: reserved.message, code: reserved.code, status: 429, resetsAt: new Date(reserved.resetsAt).toISOString() }, { 'Retry-After': String(retryAfter) });
        }
        reservation = reserved;
      } else if (!rights && who && who.role !== 'owner' && aiCall && !aiQuota.take(`${who.provider}:${who.id}`, clock())) {
        return sendJson(res, 429, { error: `Limite atteinte : ${PRO_AI_DAILY_LIMIT} analyses IA aujourd'hui pour ce compte, toutes fonctions confondues. Réessayez demain.`, status: 429 });
      }
      let passed = !opts.api;
      let completed = false;
      try {
        if (opts.api) await opts.api(req, res, () => { passed = true; });
        completed = true;
      } finally {
        // Seul un appel abouti (réponse 2xx) reste compté : erreur du fournisseur, requête refusée ou panne rendent l'unité
        if (reservation) await reservation.settle(completed && !passed && res.statusCode >= 200 && res.statusCode < 300).catch(() => {});
      }
      if (!passed) return;
      return sendJson(res, 404, { error: 'Introuvable.' });
    }
    if (isData) return rights && !rights.owner ? entitledDataFile(req, res, p, rights) : dataFile(req, res, p);
    if (isCdn) return opts.cdn === 'proxy' ? cdnProxy(req, res, p) : next();

    if (opts.mode !== 'production') {
      if (isNavigation(req, p)) res.setHeader('Cache-Control', 'no-store');
      return next();
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET'); return sendText(res, 405, 'Méthode non autorisée.'); }
    if (p !== '/' && p !== '/index.html' && distFile(req, res, p)) return;
    // Application à page unique : toute navigation interne rend index.html, jamais mis en cache
    if (isNavigation(req, p)) return distFile(req, res, '/index.html') || sendText(res, 500, 'Application absente du build.');
    return sendText(res, 404, 'Introuvable.');
  }

  return async (req: IncomingMessage, res: ServerResponse, next: Next = () => sendText(res, 404, 'Introuvable.')) => {
    try {
      await handle(req, res, next);
    } catch (error) {
      // Ligne structurée et masquée : identifiant de requête, méthode, chemin sans paramètres, message seul
      log(formatLog('error', 'http.unhandled_error', {
        request_id: String(res.getHeader(REQUEST_ID_HEADER) ?? ''),
        method: req.method,
        path: (req.url ?? '').split(/[?#]/)[0].slice(0, 200),
        error: error instanceof Error ? error.name : 'inconnue',
        message: error instanceof Error ? error.message : undefined,
      }));
      try { opts.onError?.(error); } catch { /* le suivi des erreurs ne doit jamais aggraver la panne */ }
      if (!res.headersSent) sendJson(res, 500, { error: 'Erreur serveur.' });
      else res.destroy();
    }
  };
}

/** Middlewares d'API enchaînés : chacun passe la main au suivant par `next` */
export function chainMiddlewares(...middlewares: Middleware[]): Middleware {
  return async (req, res, next) => {
    for (const middleware of middlewares) {
      let passed = false;
      await middleware(req, res, () => { passed = true; });
      if (!passed) return;
    }
    next();
  };
}
