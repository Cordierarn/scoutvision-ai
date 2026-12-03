/**
 * Tessera - construction du service de comptes Supabase à partir de la configuration validée
 *
 * Utilisée par le serveur de production : vérification des jetons (JWKS du projet, ou secret HS256 explicite),
 * appels au service d'authentification (clé publiable), état des comptes en base (accès serveur).
 */

import type { SaasConfig } from '../config';
import type { Database } from '../db/client';
import { requestOrigin, sameOriginRequest } from '../privateServer';
import { supabaseAuthBackend } from './backend';
import { createAccountService, type AccountService } from './service';
import { postgresAccountStore } from './store';
import { createPkceFlowStore, postgresFlowTable } from './pkceFlows';
import { createTokenVerifier } from './tokens';

export interface AccountFactoryOptions {
  secureCookies: boolean;
  trustProxy: boolean;
  allowedOrigins: string[];
  log?: (message: string) => void;
}

/** Service de comptes, ou null en mode legacy */
export function createAccountsFromConfig(saas: SaasConfig, database: Database | null, options: AccountFactoryOptions): AccountService | null {
  if (saas.auth.mode === 'legacy') return null;
  const supabase = saas.auth.supabase;
  if (!supabase || !database) throw new Error('Comptes Supabase : configuration ou base manquante.');
  return createAccountService({
    mode: saas.auth.mode,
    backend: supabaseAuthBackend({ authUrl: supabase.authUrl, publishableKey: supabase.publishableKey }),
    verify: createTokenVerifier({ issuer: supabase.issuer, jwksUrl: supabase.jwksUrl, ...(supabase.jwtSecret ? { jwtSecret: supabase.jwtSecret } : {}) }),
    store: postgresAccountStore(database.sql),
    flows: createPkceFlowStore(postgresFlowTable(database.sql)),
    secureCookies: options.secureCookies,
    trustProxy: options.trustProxy,
    signupOpen: supabase.signupOpen,
    ...(supabase.publicOrigin ? { publicOrigin: supabase.publicOrigin } : {}),
    sameOrigin: req => sameOriginRequest(req, { trustProxy: options.trustProxy, allowedOrigins: options.allowedOrigins }),
    requestOrigin: req => requestOrigin(req, { trustProxy: options.trustProxy }),
    ...(options.log ? { log: options.log } : {}),
  });
}
