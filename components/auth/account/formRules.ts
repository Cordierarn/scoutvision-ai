/**
 * Tessera - règles de saisie et suites d'une réponse du serveur pour les formulaires de connexion et de compte
 * (sans React, testé en Node)
 *
 * Les règles ne font que guider la saisie : le serveur garde ses propres contrôles et reste seul juge. La longueur
 * minimale du mot de passe vient de la configuration remise par le serveur (`/api/account/config`), jamais d'une
 * valeur écrite ici. Une règle renvoie `true` ou le message à afficher sous le champ (forme attendue par
 * `register(..., { validate })` de React Hook Form).
 */
import { safeNext } from '../../../services/authService';
import { type AccountMe, type ApiResult, errorOf } from './accountApi';

export type Rule = true | string;

export const requiredEmail = (value: string): Rule => (value.trim() ? true : 'Saisissez votre adresse e-mail.');
export const requiredPassword = (value: string): Rule => (value ? true : 'Saisissez votre mot de passe.');
export const requiredUsername = (value: string): Rule => (value.trim() ? true : 'Saisissez votre identifiant.');

/** Longueur minimale remise par le serveur */
export const passwordLength = (min: number) => (value: string): Rule =>
  (value.length >= min ? true : `Mot de passe trop court : ${min.toLocaleString('fr-FR')} caractères au minimum.`);

export const passwordsMatch = (confirm: string, password: string): Rule =>
  (confirm === password ? true : 'Les deux mots de passe ne correspondent pas.');

export const passwordHint = (min: number) => `${min.toLocaleString('fr-FR')} caractères au minimum, lettres et chiffres ou symboles.`;

/** Liens de confirmation ou de récupération refusés : message de la page de connexion selon `?lien=` */
export const LINK_MESSAGES: Record<string, string> = {
  invalide: 'Ce lien n\'est plus valide (déjà utilisé ou expiré). Demandez-en un nouveau.',
  utilise: 'Ce lien a déjà été utilisé ou a expiré. Si vous venez de confirmer votre adresse, connectez-vous.',
  indisponible: 'Le service de connexion est indisponible pour le moment. Réessayez dans un instant.',
};

export const RESET_LINK_EXPIRED = 'Ce lien de réinitialisation a expiré ou a déjà été utilisé : demandez-en un nouveau et ouvrez-le dans les minutes qui suivent.';

export type LoginOutcome =
  | { kind: 'redirect'; to: string }
  | {
    kind: 'error';
    message: string;
    /** Adresse à confirmer : la page propose de renvoyer le lien */
    unconfirmed: boolean;
    /** Identifiants refusés : le mot de passe est vidé, les deux champs sont marqués et décrits par le message */
    credentials: boolean;
  };

/**
 * Suite d'une demande de connexion par e-mail. La destination ne vient que du serveur (`appAccess`) et d'un chemin
 * interne vérifié (`safeNext`) : sans accès à l'application, le compte arrive sur sa page.
 */
export function loginOutcome(r: ApiResult<AccountMe>, next: string | null, hash: string): LoginOutcome {
  if (r.ok && r.data.authenticated) return { kind: 'redirect', to: r.data.appAccess ? `${safeNext(next)}${hash}` : '/compte' };
  return { kind: 'error', message: errorOf(r, 'Connexion impossible pour le moment.'), unconfirmed: r.data.code === 'email_not_confirmed', credentials: r.status === 401 };
}

export interface FormMessage { kind: 'error' | 'success'; text: string }

/** Réponse d'un envoi d'e-mail (lien de confirmation ou de récupération) : le texte vient du serveur */
export function mailOutcome(r: ApiResult<unknown>): FormMessage {
  return r.ok ? { kind: 'success', text: r.data.message ?? 'E-mail envoyé.' } : { kind: 'error', text: errorOf(r, 'Envoi impossible pour le moment.') };
}
