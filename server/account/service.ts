/**
 * Tessera - comptes clients (Supabase Auth), serveur uniquement
 *
 * Le navigateur ne voit jamais un jeton : le serveur appelle Supabase Auth, puis garde la session dans deux
 * cookies HttpOnly (accès, rafraîchissement ; Secure et préfixe __Host- en production ; SameSite=Lax).
 * À chaque requête :
 *   1. jeton d'accès vérifié localement (signature, émetteur, audience, expiration : tokens.ts) ;
 *   2. jeton expiré : rafraîchi par le serveur, une seule fois pour toutes les requêtes simultanées (onglets
 *      multiples), nouveaux cookies posés ; échec : cookies effacés ;
 *   3. état du compte lu en base (store.ts, cache de 30 s) : session révoquée, compte banni ou supprimé =
 *      cookies effacés ; adresse non confirmée ; statut du profil ; propriétaire.
 * Panne de la base ou du service d'authentification : accès refusé (jamais accordé par défaut), cookies gardés.
 *
 * Accès à l'application : adresse confirmée et profil « active ». Inscription : profil « pending », aucun accès
 * aux données. Propriétaire : table tessera.owners, désigné par l'outil d'administration seulement.
 *
 * Parcours (JSON, même origine exigée pour toute écriture) :
 *   GET  /api/account/config    mode, inscription ouverte
 *   GET  /api/account/me        identité vérifiée (jamais lue dans la requête)
 *   POST /api/account/signup    { email, password, displayName }
 *   POST /api/account/login     { email, password }
 *   POST /api/account/logout    { scope?: 'local' | 'global' }
 *   POST /api/account/resend    { email }       (réponse identique que l'adresse existe ou non)
 *   POST /api/account/recover   { email }       (idem)
 *   POST /api/account/password  { password }    (session ouverte par un lien d'e-mail depuis moins de 15 minutes)
 *   POST /api/account/profile   { displayName }
 *   GET  /auth/confirm   lien des e-mails, puis redirection interne fixe :
 *        ?f=…&code=…                      modèles par défaut de Supabase (flux PKCE, vérificateur gardé par le serveur)
 *        ?token_hash=…&type=email|recovery   modèles personnalisés
 */

import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isFailure, type AuthBackend, type AuthErrorCode, type AuthTokens } from './backend';
import type { AccountState, AccountStatus, AccountStore } from './store';
import { cleanDisplayName } from './store';
import { TokenError, type AccessClaims, type VerifyAccessToken } from './tokens';
import { FLOW_ID_PATTERN, FLOW_TTL_MS, newFlowId, type FlowKind, type PkceFlowStore, type PkceMaterial } from './pkceFlows';
import { clientIp } from '../clientIp';
import { createRateLimiter } from '../scoutReport';
import { readBody } from '../scoutReportPlugin';
import { readCookie } from '../auth';
import type { AuthMode } from '../config';

// ============================================
// IDENTITÉ
// ============================================

export interface AccountIdentity {
  provider: 'supabase';
  userId: string;
  sessionId: string;
  email: string;
  displayName: string;
  /** « unverified » : adresse non confirmée */
  status: AccountStatus | 'unverified';
  owner: boolean;
  /** Accès à l'application football (adresse confirmée et profil actif) */
  appAccess: boolean;
}

export const ACCOUNT_API_PREFIX = '/api/account/';
export const CONFIRM_PATH = '/auth/confirm';
export const ACCOUNT_PAGES_PREFIX = '/compte';
export const ACCOUNT_LOGIN_PAGE = '/compte/connexion';
export const PASSWORD_MIN_LENGTH = 10;
const PASSWORD_MAX_BYTES = 72;
const REFRESH_COOKIE_MAX_AGE_S = 30 * 24 * 3600;
/**
 * Changement de mot de passe : réservé à une session ouverte par un lien reçu par e-mail (récupération en flux PKCE :
 * « recovery » ; lien token_hash : « otp »), pendant 15 minutes. Une session ouverte par mot de passe ne suffit pas :
 * une session détournée (poste laissé ouvert, script injecté) ne permet pas de s'approprier le compte.
 */
const EMAIL_LINK_METHODS = new Set(['recovery', 'otp']);
export const PASSWORD_CHANGE_WINDOW_S = 15 * 60;

// ============================================
// COOKIES
// ============================================

export const accessCookieName = (secure: boolean) => (secure ? '__Host-tv_at' : 'tv_at');
export const refreshCookieName = (secure: boolean) => (secure ? '__Host-tv_rt' : 'tv_rt');

const cookie = (name: string, value: string, maxAge: number, secure: boolean) =>
  [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.max(0, Math.floor(maxAge))}`, ...(secure ? ['Secure'] : [])].join('; ');

/** Ajoute des Set-Cookie sans écraser ceux déjà posés sur la réponse */
export function appendSetCookie(res: ServerResponse, values: string[]) {
  const existing = res.getHeader('Set-Cookie');
  const list = existing === undefined ? [] : Array.isArray(existing) ? existing.map(String) : [String(existing)];
  res.setHeader('Set-Cookie', [...list, ...values]);
}

// ============================================
// VALIDATION
// ============================================

const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function cleanEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

/** Message d'erreur du mot de passe, ou null s'il est acceptable */
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== 'string') return 'Mot de passe manquant.';
  if (password.length < PASSWORD_MIN_LENGTH) return `Mot de passe trop court : ${PASSWORD_MIN_LENGTH} caractères au minimum.`;
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) return 'Mot de passe trop long (72 octets au plus).';
  if (!/\p{L}/u.test(password) || !/[\p{N}\p{P}\p{S}]/u.test(password)) return 'Mot de passe trop simple : mélangez lettres et chiffres ou symboles.';
  return null;
}

// ============================================
// SERVICE
// ============================================

export interface AccountServiceOptions {
  mode: AuthMode;
  backend: AuthBackend;
  verify: VerifyAccessToken;
  store: AccountStore;
  secureCookies: boolean;
  trustProxy: boolean;
  signupOpen: boolean;
  /** Origine publique (liens des e-mails) ; à défaut, celle de la requête */
  publicOrigin?: string;
  /** Contrôle d'origine du garde (mutations) */
  sameOrigin: (req: IncomingMessage) => boolean;
  /** Origine de la requête (liens des e-mails sans origine publique configurée) */
  requestOrigin: (req: IncomingMessage) => string | null;
  /** Flux PKCE des liens d'e-mail (vérificateurs chiffrés, usage unique) */
  flows: PkceFlowStore;
  /** Durée du cache de l'état d'un compte (ms) */
  stateCacheMs?: number;
  now?: () => number;
  log?: (message: string) => void;
}

const MESSAGES: Partial<Record<AuthErrorCode, string>> = {
  rate_limited: 'Trop de demandes. Réessayez dans quelques minutes.',
  unavailable: 'Le service de connexion est indisponible pour le moment. Réessayez dans un instant.',
  recovery_required: 'Pour changer de mot de passe, ouvrez le lien reçu par e-mail : il permet le changement pendant 15 minutes.',
  signup_disabled: 'Les inscriptions sont fermées.',
  weak_password: 'Mot de passe refusé : choisissez un mot de passe plus long et moins courant.',
  same_password: 'Le nouveau mot de passe doit être différent de l\'ancien.',
  user_banned: 'Ce compte est suspendu.',
};

const STATUS_FOR: Partial<Record<AuthErrorCode, number>> = { rate_limited: 429, unavailable: 503, signup_disabled: 403, weak_password: 400, same_password: 400, user_banned: 403, recovery_required: 403 };

const hashKey = (s: string) => createHash('sha256').update(s).digest('base64url').slice(0, 22);

export function createAccountService(opts: AccountServiceOptions) {
  const now = opts.now ?? Date.now;
  const log = opts.log ?? (m => console.warn(m));
  const ttl = opts.stateCacheMs ?? 30_000;
  const atName = accessCookieName(opts.secureCookies);
  const rtName = refreshCookieName(opts.secureCookies);

  const stateCache = new Map<string, { at: number; state: AccountState | null }>();
  /** Sessions déconnectées ici : refusées tout de suite, sans attendre l'expiration du cache */
  const loggedOut = new Map<string, number>();
  /** Rafraîchissements en cours ou récents, par jeton de rafraîchissement (onglets et requêtes simultanés) */
  const refreshes = new Map<string, { at: number; result: Promise<{ ok: true; value: AuthTokens } | { ok: false; code: AuthErrorCode }> }>();

  const limits = {
    signupIp: createRateLimiter(5, 3600_000, now),
    // Toutes les tentatives par adresse IP (frein à la pulvérisation de mots de passe)
    loginIp: createRateLimiter(20, 15 * 60_000, now),
    mailIp: createRateLimiter(5, 3600_000, now),
    mailEmail: createRateLimiter(3, 3600_000, now),
    password: createRateLimiter(5, 15 * 60_000, now),
    profile: createRateLimiter(30, 10 * 60_000, now),
    confirm: createRateLimiter(30, 10 * 60_000, now),
  };

  /** Échecs de connexion par e-mail (5 par 15 minutes) ; une connexion réussie les efface */
  const loginFailures = new Map<string, number[]>();
  const LOGIN_FAILURES_MAX = 5;
  const LOGIN_FAILURES_WINDOW = 15 * 60_000;
  const recentFailures = (key: string) => (loginFailures.get(key) ?? []).filter(t => now() - t < LOGIN_FAILURES_WINDOW);
  const recordFailure = (key: string) => {
    if (loginFailures.size > 10_000) loginFailures.clear();
    loginFailures.set(key, [...recentFailures(key), now()]);
  };

  const sessionCookies = (tokens: AuthTokens) => [
    cookie(atName, tokens.accessToken, Math.max(60, tokens.expiresAt - Math.floor(now() / 1000)), opts.secureCookies),
    cookie(rtName, tokens.refreshToken, REFRESH_COOKIE_MAX_AGE_S, opts.secureCookies),
  ];
  const clearCookies = (res: ServerResponse) => appendSetCookie(res, [cookie(atName, '', 0, opts.secureCookies), cookie(rtName, '', 0, opts.secureCookies)]);

  function refreshOnce(refreshToken: string) {
    const t = now();
    refreshes.forEach((v, k) => { if (t - v.at > 10_000) refreshes.delete(k); });
    const key = hashKey(refreshToken);
    const existing = refreshes.get(key);
    if (existing) return existing.result;
    const result = opts.backend.refresh(refreshToken);
    refreshes.set(key, { at: t, result });
    return result;
  }

  async function accountState(claims: AccessClaims): Promise<AccountState | null> {
    const t = now();
    const cached = stateCache.get(claims.sessionId);
    if (cached && t - cached.at < ttl) return cached.state;
    const state = await opts.store.state(claims.userId, claims.sessionId);
    if (stateCache.size > 5000) stateCache.clear();
    stateCache.set(claims.sessionId, { at: t, state });
    return state;
  }

  const forget = (sessionId: string, exp: number) => {
    stateCache.delete(sessionId);
    const t = now();
    loggedOut.forEach((e, k) => { if (e * 1000 < t) loggedOut.delete(k); });
    loggedOut.set(sessionId, exp);
  };

  function toIdentity(claims: AccessClaims, state: AccountState): AccountIdentity {
    const status: AccountIdentity['status'] = state.emailConfirmed ? state.status : 'unverified';
    return {
      provider: 'supabase', userId: claims.userId, sessionId: claims.sessionId, email: state.email || claims.email,
      displayName: state.displayName, status, owner: state.owner && status === 'active',
      appAccess: status === 'active',
    };
  }

  /** Jetons de la requête ou d'un rafraîchissement : claims vérifiées, ou null (cookies effacés si le rafraîchissement est refusé) */
  async function verifiedClaims(req: IncomingMessage, res: ServerResponse): Promise<{ claims: AccessClaims; tokens: { accessToken: string; refreshToken: string } } | null> {
    const at = readCookie(req.headers.cookie, atName);
    const rt = readCookie(req.headers.cookie, rtName);
    if (!at && !rt) return null;
    if (at) {
      try {
        return { claims: await opts.verify(at), tokens: { accessToken: at, refreshToken: rt ?? '' } };
      } catch (error) {
        // Clés de vérification injoignables (panne du service) : accès refusé, session conservée
        if (error instanceof TokenError && error.reason === 'unavailable') return null;
        // Jeton modifié ou forgé : session abandonnée ; expiré : rafraîchissement
        if (!(error instanceof TokenError && error.reason === 'expired') || !rt) { clearCookies(res); return null; }
      }
    }
    if (!rt || rt.length > 512) { clearCookies(res); return null; }
    const refreshed = await refreshOnce(rt);
    if (isFailure(refreshed)) {
      if (refreshed.code !== 'unavailable') clearCookies(res);
      return null;
    }
    let claims: AccessClaims;
    try { claims = await opts.verify(refreshed.value.accessToken); } catch (error) {
      // Clés injoignables juste après la rotation : nouveaux cookies posés quand même (le jeton de rafraîchissement
      // précédent n'est plus utilisable), accès refusé pour cette requête ; ils seront vérifiés à la suivante
      if (error instanceof TokenError && error.reason === 'unavailable') appendSetCookie(res, sessionCookies(refreshed.value));
      else clearCookies(res);
      return null;
    }
    appendSetCookie(res, sessionCookies(refreshed.value));
    return { claims, tokens: { accessToken: refreshed.value.accessToken, refreshToken: refreshed.value.refreshToken } };
  }

  /** Identité vérifiée de la requête et ses jetons ; null sans session valide. Ne lève jamais. */
  async function resolve(req: IncomingMessage, res: ServerResponse): Promise<{ identity: AccountIdentity; claims: AccessClaims; tokens: { accessToken: string; refreshToken: string } } | null> {
    try {
      const verified = await verifiedClaims(req, res);
      if (!verified) return null;
      const { claims } = verified;
      if (loggedOut.has(claims.sessionId)) { clearCookies(res); return null; }
      let state: AccountState | null;
      try {
        state = await accountState(claims);
      } catch {
        log('Comptes : état du compte illisible (base indisponible) ; accès refusé.');
        return null;
      }
      if (!state || !state.sessionActive || state.blocked) {
        stateCache.delete(claims.sessionId);
        clearCookies(res);
        return null;
      }
      return { identity: toIdentity(claims, state), claims, tokens: verified.tokens };
    } catch {
      return null;
    }
  }

  /** Identité vérifiée de la requête ; null sans session valide. Ne lève jamais. */
  const identify = async (req: IncomingMessage, res: ServerResponse): Promise<AccountIdentity | null> => (await resolve(req, res))?.identity ?? null;

  // ----- réponses -----
  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(body));
  };
  const redirect = (res: ServerResponse, location: string) => {
    res.statusCode = 303;
    res.setHeader('Location', location);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.end();
  };
  const failure = (res: ServerResponse, code: AuthErrorCode, fallback: string, status = 400) =>
    send(res, STATUS_FOR[code] ?? status, { error: MESSAGES[code] ?? fallback, code });
  const describe = (identity: AccountIdentity | null) => (identity
    ? { authenticated: true, email: identity.email, displayName: identity.displayName, status: identity.status, owner: identity.owner, appAccess: identity.appAccess && opts.mode === 'supabase', mode: opts.mode }
    : { authenticated: false, mode: opts.mode });

  const origin = (req: IncomingMessage) => opts.publicOrigin ?? opts.requestOrigin(req) ?? '';
  /** URL de retour d'un lien d'e-mail : identifiant de flux aléatoire, jamais d'autre paramètre */
  const flowUrl = (req: IncomingMessage, flowId: string) => `${origin(req)}${CONFIRM_PATH}?f=${flowId}`;
  /** Vérificateur PKCE gardé côté serveur ; un échec n'empêche pas l'envoi (le lien confirmera l'adresse sans session) */
  async function keepFlow(flowId: string, kind: FlowKind, material: PkceMaterial | null) {
    if (!material) return;
    try { await opts.flows.save(flowId, kind, material, FLOW_TTL_MS[kind]); } catch { log('Comptes : flux PKCE non enregistré (base indisponible) ; le lien ne pourra pas ouvrir de session.'); }
  }

  async function jsonBody(req: IncomingMessage, res: ServerResponse): Promise<Record<string, unknown> | null> {
    if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) { send(res, 415, { error: 'Content-Type application/json attendu.' }); return null; }
    try {
      const body = JSON.parse(await readBody(req, 8 * 1024));
      if (body && typeof body === 'object' && !Array.isArray(body)) return body as Record<string, unknown>;
    } catch { /* corps illisible */ }
    send(res, 400, { error: 'Requête invalide.' });
    return null;
  }

  const ACCEPTED = { status: 'accepted', message: 'Si cette adresse correspond à un compte, un e-mail vient d\'être envoyé.' };

  /** Traite les chemins des comptes ; false si le chemin n'en fait pas partie */
  async function handle(req: IncomingMessage, res: ServerResponse, p: string): Promise<boolean> {
    if (p === CONFIRM_PATH) { await confirm(req, res); return true; }
    if (!p.startsWith(ACCOUNT_API_PREFIX)) return false;
    const action = p.slice(ACCOUNT_API_PREFIX.length);
    const ip = clientIp(req, opts.trustProxy);

    if (req.method === 'GET' || req.method === 'HEAD') {
      if (action === 'config') { send(res, 200, { mode: opts.mode, signupOpen: opts.signupOpen, passwordMinLength: PASSWORD_MIN_LENGTH }); return true; }
      if (action === 'me') { send(res, 200, describe(await identify(req, res))); return true; }
      res.setHeader('Allow', 'POST');
      send(res, 405, { error: 'Méthode non autorisée.' });
      return true;
    }
    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); send(res, 405, { error: 'Méthode non autorisée.' }); return true; }
    // Toute écriture : origine vérifiée (en plus de SameSite=Lax)
    if (!opts.sameOrigin(req)) { send(res, 403, { error: 'Origine de la requête refusée.' }); return true; }

    switch (action) {
      case 'signup': {
        if (!opts.signupOpen) { send(res, 403, { error: MESSAGES.signup_disabled, code: 'signup_disabled' }); return true; }
        if (!limits.signupIp(ip)) { failure(res, 'rate_limited', ''); return true; }
        const body = await jsonBody(req, res); if (!body) return true;
        const email = cleanEmail(body.email);
        if (!email) { send(res, 400, { error: 'Adresse e-mail invalide.' }); return true; }
        const problem = passwordProblem(body.password);
        if (problem) { send(res, 400, { error: problem }); return true; }
        if (String(body.password).toLowerCase().includes(email.split('@')[0]) && email.split('@')[0].length >= 4) { send(res, 400, { error: 'Le mot de passe ne doit pas contenir votre adresse.' }); return true; }
        const flowId = newFlowId();
        const result = await opts.backend.signUp(email, String(body.password), cleanDisplayName(body.displayName), flowUrl(req, flowId));
        if (!isFailure(result)) await keepFlow(flowId, 'signup', result.value.pkce);
        // Délai d'envoi par adresse de Supabase (429 amont) : il ne touche que les adresses déjà inscrites ; le signaler
        // révélerait leur existence, la réponse reste donc celle d'une inscription normale
        if (isFailure(result) && result.code === 'rate_limited') log('Comptes : envoi d\'e-mail retardé par Supabase Auth (délai par adresse) ; réponse neutre.');
        else if (isFailure(result)) { failure(res, result.code, 'Inscription impossible pour le moment.'); return true; }
        // Réponse identique que l'adresse soit nouvelle ou déjà inscrite (le service masque les comptes existants)
        send(res, 202, { status: 'check_email', message: 'Compte créé : confirmez votre adresse avec le lien envoyé par e-mail.' });
        return true;
      }
      case 'login': {
        const body = await jsonBody(req, res); if (!body) return true;
        const email = cleanEmail(body.email);
        if (!email || typeof body.password !== 'string' || body.password.length > 1024) { send(res, 400, { error: 'Saisissez votre adresse e-mail et votre mot de passe.' }); return true; }
        const emailKey = `e:${hashKey(email)}`;
        if (!limits.loginIp(ip) || recentFailures(emailKey).length >= LOGIN_FAILURES_MAX) { failure(res, 'rate_limited', ''); return true; }
        const result = await opts.backend.signIn(email, body.password);
        if (isFailure(result) && (result.code === 'invalid_credentials' || result.code === 'unknown' || result.code === 'session_invalid')) recordFailure(emailKey);
        if (!isFailure(result)) loginFailures.delete(emailKey);
        if (isFailure(result)) {
          if (result.code === 'invalid_credentials' || result.code === 'unknown' || result.code === 'session_invalid') { send(res, 401, { error: 'Adresse e-mail ou mot de passe incorrect.', code: 'invalid_credentials' }); return true; }
          if (result.code === 'email_not_confirmed') { send(res, 403, { error: 'Adresse e-mail non confirmée : utilisez le lien reçu, ou demandez-en un nouveau.', code: 'email_not_confirmed' }); return true; }
          failure(res, result.code, 'Connexion impossible pour le moment.');
          return true;
        }
        let claims: AccessClaims;
        try { claims = await opts.verify(result.value.accessToken); } catch { send(res, 502, { error: 'Session refusée : jeton non vérifiable.' }); return true; }
        appendSetCookie(res, sessionCookies(result.value));
        let state: AccountState | null = null;
        try { state = await accountState(claims); } catch { /* base indisponible : identité incomplète */ }
        send(res, 200, describe(state && state.sessionActive && !state.blocked ? toIdentity(claims, state) : null));
        return true;
      }
      case 'logout': {
        const body = String(req.headers['content-type'] ?? '').startsWith('application/json') ? await jsonBody(req, res) : {};
        if (body === null) return true;
        const scope = body.scope === 'global' ? 'global' : 'local';
        // Révocation au service même si le jeton d'accès a expiré (utilisateur inactif) : rafraîchi une fois pour
        // obtenir un jeton valide, sinon le jeton de rafraîchissement d'une copie des cookies resterait utilisable
        const verified = await verifiedClaims(req, res);
        if (verified) {
          forget(verified.claims.sessionId, verified.claims.exp);
          const result = await opts.backend.signOut(verified.tokens.accessToken, scope);
          if (isFailure(result) && result.code !== 'session_invalid') log('Comptes : révocation de session non confirmée par le service (cookies effacés quand même).');
        }
        clearCookies(res);
        send(res, 200, { authenticated: false });
        return true;
      }
      case 'resend':
      case 'recover': {
        const body = await jsonBody(req, res); if (!body) return true;
        const email = cleanEmail(body.email);
        if (!email) { send(res, 400, { error: 'Adresse e-mail invalide.' }); return true; }
        if (!limits.mailIp(ip) || !limits.mailEmail(`${action}:${hashKey(email)}`)) { failure(res, 'rate_limited', ''); return true; }
        const flowId = newFlowId();
        const kind: FlowKind = action === 'resend' ? 'signup' : 'recovery';
        const result = action === 'resend'
          ? await opts.backend.resendConfirmation(email, flowUrl(req, flowId))
          : await opts.backend.requestPasswordReset(email, flowUrl(req, flowId));
        if (!isFailure(result)) await keepFlow(flowId, kind, result.value.pkce);
        // Jamais d'indication sur l'existence du compte : le délai d'envoi par adresse de Supabase (429 amont) ne
        // concerne que les adresses connues et reçoit donc la réponse neutre ; seule une panne du service est signalée.
        // Les limites propres à Tessera (par adresse IP et par e-mail, ci-dessus) restent des 429.
        if (isFailure(result) && result.code === 'unavailable') { failure(res, result.code, ''); return true; }
        if (isFailure(result) && result.code === 'rate_limited') log('Comptes : envoi d\'e-mail retardé par Supabase Auth (délai par adresse) ; réponse neutre.');
        send(res, 202, ACCEPTED);
        return true;
      }
      case 'password': {
        const resolved = await resolve(req, res);
        if (!resolved) { send(res, 401, { error: 'Session expirée : redemandez un lien de réinitialisation.', code: 'session_invalid' }); return true; }
        const { identity, claims, tokens } = resolved;
        if (!limits.password(identity.userId)) { failure(res, 'rate_limited', ''); return true; }
        // Preuve récente de l'accès à la boîte aux lettres exigée : une session ouverte par mot de passe ne suffit pas
        const nowS = Math.floor(now() / 1000);
        const viaEmailLink = claims.amr.some(a => EMAIL_LINK_METHODS.has(a.method) && a.timestamp > 0 && a.timestamp <= nowS + 60 && nowS - a.timestamp <= PASSWORD_CHANGE_WINDOW_S);
        if (!viaEmailLink) { failure(res, 'recovery_required', ''); return true; }
        const body = await jsonBody(req, res); if (!body) return true;
        const problem = passwordProblem(body.password);
        if (problem) { send(res, 400, { error: problem }); return true; }
        const result = await opts.backend.updatePassword(tokens, String(body.password));
        if (isFailure(result)) { failure(res, result.code, 'Mot de passe non modifié.'); return true; }
        // Mot de passe changé : toutes les autres sessions sont révoquées (second essai si le service ne confirme pas)
        let revoked = await opts.backend.signOut(tokens.accessToken, 'others');
        if (isFailure(revoked)) revoked = await opts.backend.signOut(tokens.accessToken, 'others');
        if (isFailure(revoked)) log('Comptes : mot de passe changé, mais révocation des autres sessions non confirmée par le service.');
        send(res, 200, { status: 'password_updated', otherSessionsRevoked: !isFailure(revoked) });
        return true;
      }
      case 'profile': {
        const identity = await identify(req, res);
        if (!identity) { send(res, 401, { error: 'Authentification requise.' }); return true; }
        if (!limits.profile(identity.userId)) { failure(res, 'rate_limited', ''); return true; }
        const body = await jsonBody(req, res); if (!body) return true;
        const displayName = cleanDisplayName(body.displayName);
        await opts.store.updateDisplayName(identity.userId, displayName);
        stateCache.delete(identity.sessionId);
        send(res, 200, describe({ ...identity, displayName }));
        return true;
      }
      default:
        send(res, 404, { error: 'Introuvable.' });
        return true;
    }
  }

  /**
   * Lien d'un e-mail : vérifié par le serveur, session posée en cookies, puis redirection interne fixe.
   * Chaque redirection se termine par un fragment vide (`#`) : le navigateur n'hérite jamais du fragment de l'URL
   * d'arrivée (un ancien lien en flux implicite y porterait des jetons), et aucun paramètre de destination n'est lu
   * (pas de redirection ouverte).
   */
  async function confirm(req: IncomingMessage, res: ServerResponse) {
    if (req.method !== 'GET') { res.statusCode = 405; res.setHeader('Allow', 'GET'); res.end(); return; }
    const go = (location: string) => redirect(res, `${location}#`);
    const LOGIN = ACCOUNT_LOGIN_PAGE;
    const FORGOT = `${ACCOUNT_PAGES_PREFIX}/mot-de-passe-oublie`;
    if (!limits.confirm(clientIp(req, opts.trustProxy))) return go(`${LOGIN}?lien=indisponible`);
    const url = new URL(req.url ?? '/', 'http://local');
    const q = (k: string) => url.searchParams.get(k) ?? '';
    const flowId = q('f');
    const validFlow = FLOW_ID_PATTERN.test(flowId);

    const openSession = async (tokens: AuthTokens, kind: FlowKind | 'email') => {
      try { await opts.verify(tokens.accessToken); } catch (error) {
        return go(`${LOGIN}?lien=${error instanceof TokenError && error.reason === 'unavailable' ? 'indisponible' : 'invalide'}`);
      }
      appendSetCookie(res, sessionCookies(tokens));
      return go(kind === 'recovery' ? `${ACCOUNT_PAGES_PREFIX}/nouveau-mot-de-passe` : `${ACCOUNT_PAGES_PREFIX}?confirme=1`);
    };

    // Erreur renvoyée par Supabase (lien expiré, déjà utilisé…) : le flux éventuel est retiré, rien n'est échangé
    if (q('error') || q('error_code')) {
      const flow = validFlow ? await opts.flows.take(flowId).catch(() => null) : null;
      return go(flow?.kind === 'recovery' ? `${FORGOT}?lien=expire` : `${LOGIN}?lien=invalide`);
    }

    // Modèles par défaut (flux PKCE) : code d'autorisation + identifiant de flux, vérificateur gardé par le serveur
    const code = q('code');
    if (code || flowId) {
      if (!validFlow || !/^[A-Za-z0-9_-]{8,256}$/.test(code)) return go(`${LOGIN}?lien=invalide`);
      let flow;
      try { flow = await opts.flows.take(flowId); } catch { return go(`${LOGIN}?lien=indisponible`); }
      // Inconnu ou déjà utilisé : aucun appel au service
      if (!flow) return go(`${LOGIN}?lien=utilise`);
      if (flow.expired) return go(flow.kind === 'recovery' ? `${FORGOT}?lien=expire` : `${LOGIN}?lien=utilise`);
      const result = await opts.backend.exchangeCode(code, flow.material);
      if (isFailure(result)) {
        if (result.code === 'unavailable') return go(`${LOGIN}?lien=indisponible`);
        // Code authentique mais flux trop ancien (Supabase : 5 minutes) : l'adresse est confirmée, la session non
        if (result.code === 'link_expired') return go(flow.kind === 'recovery' ? `${FORGOT}?lien=expire` : `${LOGIN}?confirme=1`);
        return go(flow.kind === 'recovery' ? `${FORGOT}?lien=expire` : `${LOGIN}?lien=invalide`);
      }
      return openSession(result.value, flow.kind);
    }

    // Modèles personnalisés : token_hash vérifié par le serveur
    const tokenHash = q('token_hash');
    const rawType = q('type');
    const type = rawType === 'recovery' ? 'recovery' : rawType === 'email' || rawType === 'signup' ? 'email' : null;
    if (!type || !/^[A-Za-z0-9_-]{8,256}$/.test(tokenHash)) return go(`${LOGIN}?lien=invalide`);
    const result = await opts.backend.verifyEmailLink(tokenHash, type);
    if (isFailure(result)) return go(`${LOGIN}?lien=${result.code === 'unavailable' ? 'indisponible' : 'invalide'}`);
    return openSession(result.value, type);
  }

  return { identify, handle, clearCookies };
}

export type AccountService = ReturnType<typeof createAccountService>;

/** Espace de stockage local d'un compte (navigateur) : jamais l'identifiant en clair */
export const storageNamespaceFor = (provider: 'legacy' | 'supabase', id: string) => `${provider === 'legacy' ? 'l' : 's'}-${hashKey(`${provider}:${id}`)}`;
