/**
 * Tessera - appels du navigateur aux parcours de compte (/api/account/*)
 *
 * Même origine, cookies HttpOnly gérés par le serveur : le navigateur n'envoie que ce que l'utilisateur saisit
 * et ne reçoit jamais de jeton. Les messages d'erreur affichés viennent du serveur (sûrs, sans détail interne).
 */

import { type ClientEntitlements, parseEntitlements } from '../../../services/entitlements';

export interface AccountConfig { mode: 'legacy' | 'supabase_test' | 'supabase'; signupOpen: boolean; passwordMinLength: number }
export interface AccountMe {
  authenticated: boolean;
  email?: string;
  displayName?: string;
  status?: 'pending' | 'active' | 'suspended' | 'unverified';
  owner?: boolean;
  appAccess?: boolean;
  mode?: AccountConfig['mode'];
}
export interface ApiResult<T = Record<string, unknown>> { ok: boolean; status: number; data: T & { error?: string; code?: string; message?: string } }

const NETWORK_ERROR = 'Connexion au serveur impossible. Vérifiez votre réseau et réessayez.';

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, {
      method, credentials: 'same-origin', cache: 'no-store',
      ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    let data = {} as ApiResult<T>['data'];
    try { data = await res.json(); } catch { /* réponse sans corps */ }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: NETWORK_ERROR } as ApiResult<T>['data'] };
  }
}

/** Offre du compte, lue dans la session de l'application (absente si les offres ne sont pas appliquées) */
export async function accountPlan(): Promise<ClientEntitlements | null> {
  try {
    const res = await fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) return null;
    const body = await res.json() as { entitlements?: unknown };
    return parseEntitlements(body.entitlements);
  } catch { return null; }
}

export const accountApi = {
  config: () => call<AccountConfig>('GET', '/api/account/config'),
  me: () => call<AccountMe>('GET', '/api/account/me'),
  signup: (email: string, password: string, displayName: string) => call('POST', '/api/account/signup', { email, password, displayName }),
  login: (email: string, password: string) => call<AccountMe>('POST', '/api/account/login', { email, password }),
  logout: (scope: 'local' | 'global' = 'local') => call('POST', '/api/account/logout', { scope }),
  resend: (email: string) => call('POST', '/api/account/resend', { email }),
  recover: (email: string) => call('POST', '/api/account/recover', { email }),
  password: (password: string) => call<{ otherSessionsRevoked?: boolean }>('POST', '/api/account/password', { password }),
  profile: (displayName: string) => call<AccountMe>('POST', '/api/account/profile', { displayName }),
  // Facturation : aucune de ces demandes ne porte de prix, d'offre ou d'identifiant ; le serveur ne lit que la session
  billingStatus: () => call('GET', '/api/billing/status'),
  billingSync: () => call('POST', '/api/billing/sync'),
  billingCheckout: () => call<{ url?: string }>('POST', '/api/billing/checkout'),
  billingPortal: () => call<{ url?: string }>('POST', '/api/billing/portal'),
};

/** Message d'erreur affichable d'une réponse */
export const errorOf = (r: ApiResult<unknown>, fallback: string) => r.data?.error || (r.status === 0 ? NETWORK_ERROR : fallback);
