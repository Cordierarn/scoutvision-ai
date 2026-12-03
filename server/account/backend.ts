/**
 * Tessera - appels au service Supabase Auth (serveur uniquement)
 *
 * Adaptateur étroit autour du SDK officiel @supabase/auth-js, utilisé côté serveur sans session persistée ni
 * rafraîchissement automatique : le serveur détient les jetons (cookies HttpOnly), le navigateur jamais.
 * La clé publiable est envoyée par le serveur ; aucune clé secrète (service_role) n'est utilisée.
 * Les erreurs du service sont réduites à quelques codes stables, traduits en messages sûrs par l'API.
 *
 * Liens envoyés par e-mail (inscription, nouvel envoi, récupération) : flux PKCE du SDK, compatible avec les modèles
 * d'e-mail par défaut de Supabase (retour en `?code=`, jamais de jeton dans l'URL). Chaque appel utilise un stockage
 * en mémoire neuf ; les entrées où le SDK range le vérificateur sont renvoyées à l'appelant, qui les garde chiffrées
 * côté serveur (pkceFlows.ts), puis rejouées dans un client neuf pour l'échange du code (exchangeCode).
 */

import { AuthClient, isAuthError } from '@supabase/auth-js';
import type { PkceMaterial } from './pkceFlows';

export interface AuthTokens { accessToken: string; refreshToken: string; expiresAt: number }

export type AuthErrorCode =
  | 'invalid_credentials' | 'email_not_confirmed' | 'weak_password' | 'same_password' | 'rate_limited'
  | 'link_invalid' | 'link_expired' | 'session_invalid' | 'signup_disabled' | 'user_banned' | 'unavailable' | 'unknown'
  /** Produit par Tessera (jamais par le service) : changement de mot de passe hors d'une session ouverte par un lien d'e-mail */
  | 'recovery_required';

export type AuthResult<T> = { ok: true; value: T } | { ok: false; code: AuthErrorCode };
export type AuthFailure = { ok: false; code: AuthErrorCode };

/** Échec d'un appel (garde de type explicite : le dépôt compile sans strictNullChecks) */
export const isFailure = <T>(r: AuthResult<T>): r is AuthFailure => r.ok === false;

export interface AuthBackend {
  /** Inscription : jamais d'indication sur l'existence de l'adresse (le service renvoie un compte masqué) */
  signUp(email: string, password: string, displayName: string, redirectTo?: string): Promise<AuthResult<{ confirmationRequired: boolean; pkce: PkceMaterial | null }>>;
  signIn(email: string, password: string): Promise<AuthResult<AuthTokens>>;
  refresh(refreshToken: string): Promise<AuthResult<AuthTokens>>;
  /** Révocation des sessions : local (celle-ci), global (toutes), others (les autres) */
  signOut(accessToken: string, scope: 'local' | 'global' | 'others'): Promise<AuthResult<null>>;
  resendConfirmation(email: string, redirectTo?: string): Promise<AuthResult<{ pkce: PkceMaterial | null }>>;
  requestPasswordReset(email: string, redirectTo?: string): Promise<AuthResult<{ pkce: PkceMaterial | null }>>;
  /** Lien d'un e-mail (token_hash, modèles personnalisés) : confirmation d'adresse ou récupération du mot de passe */
  verifyEmailLink(tokenHash: string, type: 'email' | 'recovery'): Promise<AuthResult<AuthTokens>>;
  /** Lien d'un e-mail (modèles par défaut, flux PKCE) : code d'autorisation échangé avec le vérificateur gardé par le serveur */
  exchangeCode(authCode: string, pkce: PkceMaterial): Promise<AuthResult<AuthTokens>>;
  updatePassword(tokens: { accessToken: string; refreshToken: string }, password: string): Promise<AuthResult<null>>;
}

/** Code stable d'une erreur du service (codes documentés de Supabase Auth, statut HTTP sinon) */
export function mapAuthError(error: unknown): AuthErrorCode {
  if (!isAuthError(error)) return 'unavailable';
  const code = (error as { code?: string }).code ?? '';
  const status = (error as { status?: number }).status ?? 0;
  if (code === 'invalid_credentials') return 'invalid_credentials';
  if (code === 'email_not_confirmed') return 'email_not_confirmed';
  if (code === 'weak_password') return 'weak_password';
  if (code === 'same_password') return 'same_password';
  if (code === 'user_banned') return 'user_banned';
  if (code === 'signup_disabled' || code === 'email_provider_disabled') return 'signup_disabled';
  if (/^over_.*rate_limit$/.test(code) || status === 429) return 'rate_limited';
  // Flux PKCE trop ancien (Supabase : 5 minutes après l'envoi) : le lien a été confirmé, mais aucune session n'est ouverte
  if (code === 'flow_state_expired') return 'link_expired';
  if (code === 'otp_expired' || code === 'otp_disabled' || code === 'flow_state_not_found' || code === 'bad_code_verifier') return 'link_invalid';
  if (/^(session_not_found|session_expired|refresh_token_not_found|refresh_token_already_used|bad_jwt|user_not_found)$/.test(code)) return 'session_invalid';
  if (status === 0 || status >= 500 || (error as { name?: string }).name === 'AuthRetryableFetchError') return 'unavailable';
  if (status === 401 || status === 403) return 'session_invalid';
  return 'unknown';
}

const tokensOf = (session: { access_token: string; refresh_token: string; expires_at?: number; expires_in?: number } | null): AuthTokens | null =>
  session ? { accessToken: session.access_token, refreshToken: session.refresh_token, expiresAt: session.expires_at ?? Math.floor(Date.now() / 1000) + (session.expires_in ?? 3600) } : null;

export interface SupabaseBackendOptions {
  authUrl: string;
  publishableKey: string;
  fetchImpl?: typeof fetch;
}

/** Stockage en mémoire propre à un appel (jamais partagé, jamais localStorage) */
export function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
}

/** Entrées PKCE laissées par le SDK dans le stockage d'un appel : vérificateur et créneau de flux */
export function pkceMaterialOf(map: Map<string, string>): PkceMaterial | null {
  const entries: Record<string, string> = {};
  let sdkFlowId: string | null = null;
  map.forEach((v, k) => {
    if (!k.endsWith('-code-verifier')) return;
    entries[k] = v;
    const m = /-flow-([A-Za-z0-9_-]+)-code-verifier$/.exec(k);
    if (m) sdkFlowId = m[1];
  });
  return Object.keys(entries).length ? { sdkFlowId, entries } : null;
}

export function supabaseAuthBackend(options: SupabaseBackendOptions): AuthBackend {
  // Un client par appel : aucun état partagé entre deux utilisateurs
  const client = () => new AuthClient({
    url: options.authUrl,
    headers: { apikey: options.publishableKey },
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    ...(options.fetchImpl ? { fetch: options.fetchImpl } : {}),
  });
  /** Client PKCE pour les liens d'e-mail : stockage en mémoire fourni (lu après l'appel), aucune session réutilisée */
  const pkceClient = (storage: ReturnType<typeof memoryStorage>) => new AuthClient({
    url: options.authUrl,
    headers: { apikey: options.publishableKey },
    flowType: 'pkce',
    persistSession: true,
    storage,
    storageKey: 'tessera',
    autoRefreshToken: false,
    detectSessionInUrl: false,
    ...(options.fetchImpl ? { fetch: options.fetchImpl } : {}),
  });
  const guard = async <T>(call: () => Promise<AuthResult<T>>): Promise<AuthResult<T>> => {
    try { return await call(); } catch (error) { return { ok: false, code: mapAuthError(error) }; }
  };

  return {
    signUp: (email, password, displayName, redirectTo) => guard(async () => {
      const storage = memoryStorage();
      const { data, error } = await pkceClient(storage).signUp({ email, password, options: { data: { display_name: displayName }, ...(redirectTo ? { emailRedirectTo: redirectTo } : {}) } });
      if (error) return { ok: false, code: mapAuthError(error) };
      return { ok: true, value: { confirmationRequired: !data.session, pkce: pkceMaterialOf(storage.map) } };
    }),
    signIn: (email, password) => guard(async () => {
      const { data, error } = await client().signInWithPassword({ email, password });
      if (error) return { ok: false, code: mapAuthError(error) };
      const tokens = tokensOf(data.session);
      return tokens ? { ok: true, value: tokens } : { ok: false, code: 'unknown' };
    }),
    refresh: refreshToken => guard(async () => {
      const { data, error } = await client().refreshSession({ refresh_token: refreshToken });
      if (error) return { ok: false, code: mapAuthError(error) };
      const tokens = tokensOf(data.session);
      return tokens ? { ok: true, value: tokens } : { ok: false, code: 'session_invalid' };
    }),
    signOut: (accessToken, scope) => guard(async () => {
      const { error } = await client().admin.signOut(accessToken, scope);
      return error ? { ok: false, code: mapAuthError(error) } : { ok: true, value: null };
    }),
    resendConfirmation: (email, redirectTo) => guard(async () => {
      const storage = memoryStorage();
      const { error } = await pkceClient(storage).resend({ type: 'signup', email, ...(redirectTo ? { options: { emailRedirectTo: redirectTo } } : {}) });
      return error ? { ok: false, code: mapAuthError(error) } : { ok: true, value: { pkce: pkceMaterialOf(storage.map) } };
    }),
    requestPasswordReset: (email, redirectTo) => guard(async () => {
      const storage = memoryStorage();
      const { error } = await pkceClient(storage).resetPasswordForEmail(email, redirectTo ? { redirectTo } : {});
      return error ? { ok: false, code: mapAuthError(error) } : { ok: true, value: { pkce: pkceMaterialOf(storage.map) } };
    }),
    exchangeCode: (authCode, pkce) => guard(async () => {
      const storage = memoryStorage(pkce.entries);
      const c = pkceClient(storage);
      const { data, error } = await (pkce.sdkFlowId ? c.exchangeCodeForSession(authCode, { flowId: pkce.sdkFlowId }) : c.exchangeCodeForSession(authCode));
      if (error) return { ok: false, code: mapAuthError(error) === 'unknown' ? 'link_invalid' : mapAuthError(error) };
      const tokens = tokensOf(data.session);
      return tokens ? { ok: true, value: tokens } : { ok: false, code: 'link_invalid' };
    }),
    verifyEmailLink: (tokenHash, type) => guard(async () => {
      const { data, error } = await client().verifyOtp({ token_hash: tokenHash, type });
      if (error) return { ok: false, code: mapAuthError(error) === 'unknown' ? 'link_invalid' : mapAuthError(error) };
      const tokens = tokensOf(data.session);
      return tokens ? { ok: true, value: tokens } : { ok: false, code: 'link_invalid' };
    }),
    updatePassword: (tokens, password) => guard(async () => {
      const c = client();
      const { error: sessionError } = await c.setSession({ access_token: tokens.accessToken, refresh_token: tokens.refreshToken });
      if (sessionError) return { ok: false, code: mapAuthError(sessionError) };
      const { error } = await c.updateUser({ password });
      return error ? { ok: false, code: mapAuthError(error) } : { ok: true, value: null };
    }),
  };
}
