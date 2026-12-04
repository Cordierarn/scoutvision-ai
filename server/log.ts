/**
 * Tessera - journal structuré, identifiant de requête et masquage (serveur uniquement)
 *
 * - Une ligne JSON par événement : `{"level","event","request_id",…}`, lisible par un drain de journaux Heroku.
 * - Identifiant de requête : repris de l'en-tête `X-Request-Id` posé par le routeur Heroku (proxy de confiance
 *   seulement, format borné), sinon tiré au hasard ; renvoyé dans la réponse pour relier une plainte, une ligne
 *   du routeur et une ligne du serveur.
 * - Masquage : toute chaîne écrite passe par `redact` (retours à la ligne, adresses e-mail, jetons, clés, URL
 *   de base, cookies, paramètres sensibles). Le journal ne reçoit jamais de corps de requête, de cookie ni
 *   d'en-tête d'autorisation ; le masquage est une seconde barrière pour ce qu'un message d'erreur pourrait citer.
 */
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export const REQUEST_ID_HEADER = 'X-Request-Id';
/** Identifiant reçu accepté : celui du routeur Heroku (UUID) ou tout jeton court sans caractère spécial */
const INCOMING_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;

/** Identifiant de la requête : celui du proxy de confiance s'il est bien formé, sinon un UUID neuf */
export function requestIdFor(req: IncomingMessage, trustProxy: boolean): string {
  const incoming = req.headers['x-request-id'];
  if (trustProxy && typeof incoming === 'string' && INCOMING_REQUEST_ID.test(incoming)) return incoming;
  return randomUUID();
}

const MASKS: ReadonlyArray<[RegExp, string]> = [
  // URL de base de données avec identifiants
  [/\b(?:postgres(?:ql)?|mysql|redis):\/\/[^\s'"]+/gi, '[url-base]'],
  // JWT (en-tête.charge.signature)
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, '[jeton]'],
  // En-tête d'autorisation
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [masqué]'],
  // Clés Stripe, Supabase, Anthropic, Google, secret de webhook
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{6,}/g, '[clé]'],
  [/\bwhsec_[A-Za-z0-9]{6,}/g, '[clé]'],
  [/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{6,}/g, '[clé]'],
  [/\bsk-ant-[A-Za-z0-9_-]{6,}/g, '[clé]'],
  [/\bAIza[A-Za-z0-9_-]{20,}/g, '[clé]'],
  // Cookies de session
  [/\b(__Host-[A-Za-z0-9_-]+|sv_session|tv_at|tv_rt)=[^;\s]+/g, '$1=[masqué]'],
  // Paramètres d'adresse sensibles (lien d'e-mail, code d'échange, clés)
  [/([?&](?:f|code|token|token_hash|access_token|refresh_token|key|apikey|api_key|secret|password|email)=)[^&#\s'"]+/gi, '$1[masqué]'],
  // Adresses e-mail
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[e-mail]'],
];

/** Chaîne sûre pour le journal : une seule ligne, bornée, sans donnée personnelle ni secret reconnaissable */
export function redact(text: unknown, max = 500): string {
  let s = typeof text === 'string' ? text : text instanceof Error ? `${text.name}: ${text.message}` : String(text ?? '');
  // Injection de journal : ni retour à la ligne ni caractère de contrôle
  s = s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ');
  for (const [pattern, replacement] of MASKS) s = s.replace(pattern, replacement);
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

export type LogLevel = 'info' | 'warn' | 'error';
export type LogFields = Record<string, string | number | boolean | null | undefined>;

/** Ligne JSON d'un événement ; chaque valeur texte est masquée, les champs vides sont omis */
export function formatLog(level: LogLevel, event: string, fields: LogFields = {}): string {
  const out: Record<string, string | number | boolean | null> = { level, event: redact(event, 80) };
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    out[key] = typeof value === 'string' ? redact(value, key === 'stack' ? 4000 : 500) : value;
  }
  return JSON.stringify(out);
}

/** Pile d'appels réduite aux cadres utiles, masquée (journal d'une exception non interceptée) */
export const errorFields = (error: unknown): LogFields => error instanceof Error
  ? { error: error.name, message: error.message, stack: (error.stack ?? '').split('\n').slice(1, 12).map(l => l.trim()).join(' | ') }
  : { error: 'inconnue', message: String(error) };
