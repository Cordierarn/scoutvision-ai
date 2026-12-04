/**
 * Tessera - contexte de rendu des pages publiques, fixé par le serveur
 *
 * Rien ici ne vient de la requête : configuration du serveur (inscriptions, adresse de contact, indexation) et
 * règles du catalogue (fonctions retenues faute de droit de données). Le même contexte sert au rendu et aux tests.
 */
import type { CustomerFeatureId } from '../../server/entitlements/plans';
import type { SiteOptions } from './routes';

export interface SiteContext extends SiteOptions {
  /** Inscriptions ouvertes (comptes Supabase et TESSERA_SIGNUP=open) : la page d'inscription accepte un compte */
  signUpOpen: boolean;
  /** Fonctions retenues pour tout compte client (`pendingFeatures` des droits confirmés par le serveur) */
  withheld: readonly CustomerFeatureId[];
}
