/**
 * ScoutVision - session côté navigateur
 *
 * Le navigateur ne détient jamais de jeton lisible : la session est un cookie HttpOnly posé par
 * le serveur (comptes historiques : POST /api/auth/login ; comptes Supabase : POST /api/account/login).
 * Ce module se contente de demander l'état de la session, de se déconnecter, et de renvoyer vers la page
 * de connexion quand le serveur répond 401. Rien n'est écrit dans localStorage ni sessionStorage.
 */

import { createContext, useContext } from 'react';
import { type ClientEntitlements, parseEntitlements } from './entitlements';

/**
 * Rôle du compte, lu dans la réponse de /api/auth/session. Le serveur le tire de la session vérifiée et
 * refuse lui-même à tout autre rôle que le propriétaire les ressources réservées (403) : côté navigateur,
 * le rôle ne sert qu'à ne pas proposer une page qui serait refusée.
 */
export type Role = 'owner' | 'pro' | 'member';
export interface SessionState {
  user: string | null;
  open: boolean;
  role: Role;
  /** Origine de la session : comptes historiques ou Supabase Auth */
  provider: 'legacy' | 'supabase';
  /** Espace de stockage local propre au compte ('' : propriétaire historique, données existantes du navigateur) */
  storageNamespace: string;
  /** Droits de l'offre calculés par le serveur ; null : offres non appliquées (toutes les fonctions client proposées) */
  entitlements: ClientEntitlements | null;
}

/** Vues réservées au propriétaire (le serveur refuse leurs ressources à tout autre rôle) */
const OWNER_ONLY_VIEWS: ReadonlySet<string> = new Set(['FORECAST', 'LAB']);

/** Une vue est-elle proposée à ce rôle ? */
export const viewAllowed = (role: Role, view: string): boolean => role === 'owner' || !OWNER_ONLY_VIEWS.has(view);

/** Vue à ouvrir : celle demandée si elle est proposée à ce rôle, sinon la vue d'accueil */
export const resolveView = (role: Role, requested: string, home: string): string => (viewAllowed(role, requested) ? requested : home);
export type SessionCheck = { status: 'authenticated'; session: SessionState } | { status: 'no_app_access' } | { status: 'anonymous' } | { status: 'error' };
/** Page du compte (comptes Supabase) : statut, profil, déconnexion */
export const ACCOUNT_PATH = '/compte';

export const LOGIN_PATH = '/login';

/**
 * Destination de retour : chemin interne uniquement (même règle que le serveur). Caractères de
 * contrôle, espaces et barres obliques inverses refusés : le navigateur retire tabulations et
 * retours à la ligne d'une URL (« /\t/site » deviendrait « //site »).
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

/** Page de connexion avec retour à l'emplacement courant (le fragment, ex. #partage=…, est conservé) */
export function loginUrl(): string {
  const here = `${window.location.pathname}${window.location.search}`;
  const next = safeNext(here);
  return `${LOGIN_PATH}${next === '/' ? '' : `?next=${encodeURIComponent(next)}`}${window.location.hash}`;
}

export function redirectToLogin(): void {
  window.location.replace(loginUrl());
}

export async function checkSession(): Promise<SessionCheck> {
  try {
    const res = await fetch('/api/auth/session', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return { status: 'error' };
    const body = await res.json() as { authenticated?: boolean; user?: string | null; open?: boolean; role?: unknown; provider?: unknown; appAccess?: unknown; storageNamespace?: unknown; entitlementsEnforced?: unknown; entitlements?: unknown };
    if (!body.authenticated) return { status: 'anonymous' };
    if (body.appAccess === false) return { status: 'no_app_access' };
    // Offres appliquées par le serveur : sans droits lisibles, l'application n'est pas montée (nouvel essai proposé)
    const entitlements = body.entitlementsEnforced === true ? parseEntitlements(body.entitlements) : null;
    if (body.entitlementsEnforced === true && !entitlements) return { status: 'error' };
    const role: Role = body.role === 'pro' || body.role === 'member' ? body.role : body.open === true || body.role === 'owner' ? 'owner' : 'member';
    return {
      status: 'authenticated',
      session: {
        user: body.user ?? null, open: body.open === true, role,
        provider: body.provider === 'supabase' ? 'supabase' : 'legacy',
        storageNamespace: typeof body.storageNamespace === 'string' && /^[A-Za-z0-9_-]{0,40}$/.test(body.storageNamespace) ? body.storageNamespace : 'inconnu',
        entitlements,
      },
    };
  } catch {
    return { status: 'error' };
  }
}

export type LoginResult = { ok: true } | { ok: false; status: number; message: string };

export async function login(username: string, password: string): Promise<LoginResult> {
  let res: Response;
  try {
    res = await fetch('/api/auth/login', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }),
    });
  } catch {
    return { ok: false, status: 0, message: 'Connexion au serveur impossible. Vérifiez votre réseau et réessayez.' };
  }
  if (res.ok) return { ok: true };
  if (res.status === 401) return { ok: false, status: 401, message: 'Identifiants incorrects.' };
  if (res.status === 429) {
    const wait = Number(res.headers.get('Retry-After')) || 900;
    const minutes = Math.max(1, Math.ceil(wait / 60));
    return { ok: false, status: 429, message: `Trop de tentatives. Réessayez dans ${minutes} minute${minutes > 1 ? 's' : ''}.` };
  }
  return { ok: false, status: res.status, message: 'Le serveur n\'a pas pu traiter la connexion. Réessayez dans un instant.' };
}

export async function logout(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', cache: 'no-store' });
  } finally {
    window.location.replace(LOGIN_PATH);
  }
}

/**
 * Session expirée pendant l'utilisation : toute réponse 401 d'une requête de l'application renvoie
 * vers la page de connexion. Retour arrière depuis le cache du navigateur (bfcache) : la session
 * est revérifiée avant de laisser la page affichée.
 */
export function installSessionGuard(): void {
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const res = await original(input, init);
    if (res.status === 401) {
      const url = new URL(typeof input === 'string' || input instanceof URL ? input.toString() : input.url, window.location.href);
      if (url.origin === window.location.origin && !url.pathname.startsWith('/api/auth/')) redirectToLogin();
    }
    return res;
  };
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    document.documentElement.style.visibility = 'hidden';
    void checkSession().then(r => {
      if (r.status === 'authenticated') document.documentElement.style.visibility = '';
      else redirectToLogin();
    });
  });
}

export const AuthContext = createContext<SessionState>({ user: null, open: true, role: 'owner', provider: 'legacy', storageNamespace: '', entitlements: null });
export const useAuth = () => useContext(AuthContext);

/** Nom affiché : identifiant avec une majuscule (« scout » → « Scout ») */
export const displayName = (user: string | null) => (user ? user.charAt(0).toUpperCase() + user.slice(1) : '');
