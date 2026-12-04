#!/usr/bin/env node
/**
 * Tessera - comparaison de la configuration Supabase Auth avec le dépôt (phase 5E), en lecture seule
 *
 *   node scripts/supabase_auth_check.mjs
 *       Sans identifiants : essai à blanc. Affiche ce que le dépôt attend (sujets, empreintes des modèles,
 *       origine et adresses de retour) et sort en 0 sans aucun appel réseau.
 *   SUPABASE_ACCESS_TOKEN=… SUPABASE_PROJECT_REF=… TESSERA_PUBLIC_ORIGIN=https://… node scripts/supabase_auth_check.mjs
 *       Lit GET /v1/projects/{ref}/config/auth (API de gestion Supabase) et compare : modèles et sujets des deux
 *       e-mails, Site URL, liste des adresses de retour (aucun autre hôte, aucun joker d'hôte), confirmation
 *       d'adresse exigée, inscriptions fermées sauf TESSERA_SIGNUP=open, longueur minimale du mot de passe, SMTP
 *       personnalisé, CAPTCHA, débit d'envoi. Code 1 si un écart bloque.
 *
 * Ne modifie jamais Supabase (aucun PATCH, aucune écriture) ; n'affiche ni le jeton ni le contenu des modèles
 * distants, seulement des empreintes. Le jeton d'accès personnel reste dans l'environnement de la personne qui lance.
 * Noms des champs : API de gestion Supabase v1 (à revérifier au premier passage réel, l'API évolue).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const TEMPLATES = [
  { id: 'auth-confirm-signup', subjectField: 'mailer_subjects_confirmation', contentField: 'mailer_templates_confirmation_content' },
  { id: 'auth-reset-password', subjectField: 'mailer_subjects_recovery', contentField: 'mailer_templates_recovery_content' },
];

const normalize = html => String(html ?? '').replace(/\r\n/g, '\n').trim();
export const fingerprint = html => createHash('sha256').update(normalize(html)).digest('hex').slice(0, 16);

/** Modèles du dépôt : HTML généré par brand:build, sujet = balise <title> */
export function expectedTemplates(root = ROOT) {
  return TEMPLATES.map(t => {
    const html = readFileSync(path.join(root, 'brand/templates/email', `${t.id}.html`), 'utf8');
    const subject = (/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '').replace(/&amp;/g, '&').replace(/&#39;/g, '\'').trim();
    return { ...t, subject, html, fingerprint: fingerprint(html) };
  });
}

/**
 * Écarts entre la configuration distante et l'attendu. `blocking` : à corriger avant le lancement ; `info` : à noter.
 * Fonction pure (testée sans réseau).
 */
export function compareAuthConfig(remote, { origin, signupOpen, templates }) {
  const blocking = [];
  const info = [];
  const confirm = `${origin}/auth/confirm`;
  if (remote.site_url !== origin) blocking.push(`Site URL différente de l'origine publique (attendu ${origin})`);
  const allow = String(remote.uri_allow_list ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (allow.length === 0) blocking.push(`liste des adresses de retour vide (attendu ${confirm})`);
  for (const entry of allow) {
    let host = null;
    try { host = new URL(entry.replace(/\*+/g, 'x')).origin; } catch { /* illisible */ }
    // Un joker dans l'hôte (https://*.exemple) donne un autre hôte une fois remplacé : refusé comme tout autre hôte
    if (!host || host !== origin) blocking.push(`adresse de retour hors de l'origine publique : ${entry.replace(/[?#].*$/, '')}`);
    else if (!entry.startsWith(confirm)) info.push(`adresse de retour autre que ${confirm} : ${entry}`);
  }
  if (remote.mailer_autoconfirm === true) blocking.push('confirmation d\'adresse désactivée (mailer_autoconfirm)');
  if (remote.external_email_enabled === false) blocking.push('connexion par e-mail désactivée');
  if (!signupOpen && remote.disable_signup !== true) blocking.push('inscriptions ouvertes chez Supabase alors que TESSERA_SIGNUP n\'est pas « open »');
  if (typeof remote.password_min_length === 'number' && remote.password_min_length < 10) blocking.push(`longueur minimale du mot de passe ${remote.password_min_length} (< 10, règle du serveur)`);
  for (const t of templates) {
    if ((remote[t.subjectField] ?? '').trim() !== t.subject) blocking.push(`${t.id} : sujet différent (attendu « ${t.subject} »)`);
    const remoteFp = remote[t.contentField] ? fingerprint(remote[t.contentField]) : 'absent';
    if (remoteFp !== t.fingerprint) blocking.push(`${t.id} : modèle différent du dépôt (empreinte ${remoteFp}, attendu ${t.fingerprint})`);
  }
  if (!remote.smtp_host) blocking.push('SMTP personnalisé absent (service intégré de Supabase : essais seulement)');
  else info.push('SMTP personnalisé configuré (domaine, SPF, DKIM, DMARC à vérifier hors de cet outil)');
  info.push(`CAPTCHA : ${remote.security_captcha_enabled ? `actif (${remote.security_captcha_provider ?? '?'})` : 'inactif'}`);
  if (remote.rate_limit_email_sent !== undefined) info.push(`débit d'envoi d'e-mails : ${remote.rate_limit_email_sent} par heure`);
  return { blocking, info };
}

async function main() {
  const templates = expectedTemplates();
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  const ref = process.env.SUPABASE_PROJECT_REF;
  const originRaw = process.env.TESSERA_PUBLIC_ORIGIN;
  if (!token || !ref || !originRaw) {
    console.log('Essai à blanc (SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF ou TESSERA_PUBLIC_ORIGIN absent) : aucun appel.');
    console.log('Attendu dans Supabase (Authentication) :');
    console.log('  Site URL : <origine publique> ; adresses de retour : <origine publique>/auth/confirm uniquement');
    console.log('  Confirmation d\'adresse exigée ; inscriptions fermées sauf TESSERA_SIGNUP=open ; mot de passe ≥ 10 caractères');
    for (const t of templates) console.log(`  ${t.id} : sujet « ${t.subject} », modèle brand/templates/email/${t.id}.html (empreinte ${t.fingerprint})`);
    console.log('  SMTP personnalisé (UE), débit d\'envoi relevé, CAPTCHA décidé : voir docs/launch/auth-email.md');
    return 0;
  }
  if (!/^[a-z0-9]{10,40}$/.test(ref)) { console.log('SUPABASE_PROJECT_REF mal formée.'); return 2; }
  let origin;
  try { origin = new URL(originRaw).origin; } catch { console.log('TESSERA_PUBLIC_ORIGIN illisible.'); return 2; }
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/config/auth`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) { console.log(`API de gestion Supabase : HTTP ${res.status} (jeton, projet ou droits).`); return 2; }
  const { blocking, info } = compareAuthConfig(await res.json(), { origin, signupOpen: process.env.TESSERA_SIGNUP === 'open', templates });
  const show = s => s.split(origin).join('<origine>');
  info.forEach(i => console.log(`info   ${show(i)}`));
  blocking.forEach(b => console.log(`ÉCART  ${show(b)}`));
  console.log(blocking.length ? `\n${blocking.length} écart(s) à corriger dans le tableau de bord Supabase (cet outil ne modifie rien).` : '\nConfiguration conforme au dépôt.');
  return blocking.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then(code => { process.exitCode = code; }, () => { console.log('Comparaison impossible (réseau ou réponse illisible).'); process.exitCode = 2; });
}
