/**
 * Tessera - vérification des jetons d'accès Supabase Auth (serveur)
 *
 * Chaque jeton est vérifié localement, sans faire confiance à son contenu avant la signature :
 * - signature : clés publiques du projet (JWKS, /auth/v1/.well-known/jwks.json : ES256, RS256 ou EdDSA), ou
 *   HS256 seulement si un secret est explicitement configuré (projets sur l'ancienne signature) ;
 *   `alg: none` et tout algorithme hors liste sont refusés ;
 * - émetteur (iss) = service d'authentification du projet, audience et rôle = « authenticated », expiration ;
 * - sub et session_id : uuid ; sessions anonymes refusées.
 * Clés publiques injoignables (panne ou délai du service d'authentification) : erreur « unavailable », distincte
 * d'un jeton invalide. L'accès est refusé dans les deux cas, mais seule une signature réellement refusée fait
 * abandonner la session (une panne passagère ne déconnecte personne).
 * La révocation (déconnexion, mot de passe changé, compte banni) est vérifiée ensuite en base (auth.sessions).
 */

import { createLocalJWKSet, createRemoteJWKSet, errors, jwtVerify, type JSONWebKeySet, type JWTPayload, type JWTVerifyGetKey } from 'jose';

export interface AccessClaims {
  userId: string;
  sessionId: string;
  email: string;
  /** Expiration (secondes depuis l'époque) */
  exp: number;
  aal?: string;
  /** Méthodes d'authentification de la session (amr) : « password », « recovery », « otp »… et leur date (secondes) */
  amr: { method: string; timestamp: number }[];
}

export class TokenError extends Error {
  constructor(public readonly reason: 'expired' | 'invalid' | 'unavailable') {
    super(reason === 'expired' ? 'jeton expiré' : reason === 'invalid' ? 'jeton invalide' : 'clés de vérification indisponibles');
    this.name = 'TokenError';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ASYMMETRIC = ['ES256', 'RS256', 'EdDSA'];
const MAX_TOKEN_LENGTH = 8192;

/** Refus dus au jeton lui-même (signature, claims, format, clé inconnue) ; toute autre erreur vient de la récupération des clés */
const TOKEN_FAULTS = [
  errors.JWTClaimValidationFailed, errors.JWSSignatureVerificationFailed, errors.JWSInvalid, errors.JWTInvalid,
  errors.JOSEAlgNotAllowed, errors.JOSENotSupported, errors.JWKSNoMatchingKey, errors.JWKSMultipleMatchingKeys,
];

/** amr : tableau d'objets { method, timestamp } (Supabase Auth) ou de simples chaînes */
function amrOf(value: unknown): AccessClaims['amr'] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 20).flatMap(e => {
    if (typeof e === 'string') return [{ method: e, timestamp: 0 }];
    if (e && typeof e === 'object' && typeof (e as { method?: unknown }).method === 'string') {
      const t = (e as { timestamp?: unknown }).timestamp;
      return [{ method: (e as { method: string }).method, timestamp: typeof t === 'number' && Number.isFinite(t) ? t : 0 }];
    }
    return [];
  });
}

export interface TokenVerifierOptions {
  issuer: string;
  /** Clés distantes (production) */
  jwksUrl?: string;
  /** Clés fournies directement (tests, service local) */
  jwks?: JSONWebKeySet;
  /** Secret HS256 (projets sur l'ancienne signature) */
  jwtSecret?: string;
  /** Tolérance d'horloge (secondes) */
  clockToleranceSeconds?: number;
  /** Horloge (tests) */
  now?: () => number;
}

export type VerifyAccessToken = (token: string) => Promise<AccessClaims>;

export function createTokenVerifier(options: TokenVerifierOptions): VerifyAccessToken {
  const keySet: JWTVerifyGetKey | null = options.jwks
    ? createLocalJWKSet(options.jwks)
    : options.jwksUrl ? createRemoteJWKSet(new URL(options.jwksUrl), { cacheMaxAge: 10 * 60_000, cooldownDuration: 30_000, timeoutDuration: 5000 }) : null;
  const secret = options.jwtSecret ? new TextEncoder().encode(options.jwtSecret) : null;
  if (!keySet && !secret) throw new Error('Vérification des jetons : aucune clé (JWKS ou secret) configurée.');

  return async (token: string) => {
    if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH || token.split('.').length !== 3) throw new TokenError('invalid');
    let alg: string;
    try { alg = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8')).alg; } catch { throw new TokenError('invalid'); }
    const common = {
      issuer: options.issuer,
      audience: 'authenticated',
      clockTolerance: options.clockToleranceSeconds ?? 5,
      requiredClaims: ['exp', 'sub', 'iat'],
      ...(options.now ? { currentDate: new Date(options.now()) } : {}),
    };
    let payload: JWTPayload;
    try {
      if (alg === 'HS256') {
        if (!secret) throw new TokenError('invalid');
        ({ payload } = await jwtVerify(token, secret, { ...common, algorithms: ['HS256'] }));
      } else {
        if (!keySet || !ASYMMETRIC.includes(alg)) throw new TokenError('invalid');
        ({ payload } = await jwtVerify(token, keySet, { ...common, algorithms: ASYMMETRIC }));
      }
    } catch (error) {
      if (error instanceof TokenError) throw error;
      if (error instanceof errors.JWTExpired) throw new TokenError('expired');
      // Clés du projet injoignables (délai, réponse en erreur, réseau) : ni valide ni invalide
      throw new TokenError(TOKEN_FAULTS.some(kind => error instanceof kind) ? 'invalid' : 'unavailable');
    }
    const p = payload as JWTPayload & { role?: unknown; session_id?: unknown; email?: unknown; is_anonymous?: unknown; aal?: unknown; amr?: unknown };
    if (p.role !== 'authenticated' || p.is_anonymous === true) throw new TokenError('invalid');
    if (typeof p.sub !== 'string' || !UUID.test(p.sub)) throw new TokenError('invalid');
    if (typeof p.session_id !== 'string' || !UUID.test(p.session_id)) throw new TokenError('invalid');
    return {
      userId: p.sub.toLowerCase(),
      sessionId: p.session_id.toLowerCase(),
      email: typeof p.email === 'string' ? p.email : '',
      exp: p.exp as number,
      ...(typeof p.aal === 'string' ? { aal: p.aal } : {}),
      amr: amrOf(p.amr),
    };
  };
}
