#!/usr/bin/env node
/**
 * Tessera - essai de bout en bout des comptes : Tessera (build de production, TESSERA_AUTH_MODE=supabase,
 * TESSERA_SIGNUP=open, sur http://localhost:4173) + Supabase Auth réel lancé en local + boîte SMTP locale qui écrit
 * des fichiers .eml. Jamais contre la production : il crée des comptes fictifs (@exemple.invalid).
 * Mise en place : docs/authentication.md (Testing).
 *
 *   DATABASE_URL=postgres://…/base_locale node scripts/auth_e2e.mjs <dossier des e-mails>
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const BASE = 'http://localhost:4173';
const MAIL = process.argv[2];
const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DB = process.env.DATABASE_URL;
// Garde-fou : base locale uniquement (jamais un projet Supabase distant ni la production)
if (!DB || !/^postgres(ql)?:\/\/[^@]*@(127\.0\.0\.1|localhost)(:\d+)?\//.test(DB)) { console.error('DATABASE_URL locale (127.0.0.1 ou localhost) exigée.'); process.exit(2); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (label, ok, detail = '') => { console.log(`${ok ? 'OK   ' : 'ÉCHEC'}  ${label}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };

class Jar {
  constructor() { this.c = new Map(); }
  apply(res) { for (const s of res.headers.getSetCookie()) { const [p] = s.split(';'); const i = p.indexOf('='); const k = p.slice(0, i); if (/Max-Age=0\b/.test(s)) this.c.delete(k); else this.c.set(k, p.slice(i + 1)); } }
  header() { return [...this.c].map(([k, v]) => `${k}=${v}`).join('; '); }
  clone() { const j = new Jar(); j.c = new Map(this.c); return j; }
}
async function req(jar, p, { body, method, headers = {} } = {}) {
  const res = await fetch(`${BASE}${p}`, {
    method: method ?? (body ? 'POST' : 'GET'), redirect: 'manual',
    headers: { ...(jar ? { Cookie: jar.header() } : {}), ...(body ? { 'Content-Type': 'application/json', Origin: BASE } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  jar?.apply(res);
  return res;
}
const json = async r => { try { return await r.json(); } catch { return {}; } };
const mailsFor = email => readdirSync(MAIL).filter(f => f.endsWith(`-${email}.eml`)).sort();
async function nextLink(email, before, type) {
  for (let i = 0; i < 50; i++) {
    const files = mailsFor(email);
    if (files.length > before) {
      const raw = readFileSync(path.join(MAIL, files.at(-1)), 'utf8').replace(/=\r?\n/g, '').replace(/=3D/g, '=');
      const m = raw.match(/href="(http:\/\/localhost:4173\/auth\/confirm\?token_hash=[^"&]+&(?:amp;)?type=(\w+))"/);
      if (m) { check(`e-mail « ${type} » reçu, lien serveur /auth/confirm`, m[2] === type); return m[1].replace('&amp;', '&').replace('http://localhost:4173', ''); }
    }
    await sleep(200);
  }
  check(`e-mail « ${type} » reçu`, false); return null;
}
const admin = (...args) => execFileSync('node', ['dist-server/admin.js', ...args], { cwd: REPO, env: { ...process.env, DATABASE_URL: DB }, encoding: 'utf8' }).trim();
const adminFails = (...args) => { try { admin(...args); return false; } catch { return true; } };

const A = 'scout.a@exemple.invalid', B = 'scout.b@exemple.invalid', PW = 'Mot2passe-essai-local', PW2 = 'Nouveau-mot2passe-essai';

console.log('--- anonyme');
let r = await req(null, '/', { headers: { Accept: 'text/html' } });
check('anonyme : / → /compte/connexion', r.status === 302 && r.headers.get('location') === '/compte/connexion');
check('anonyme : données 401', (await req(null, '/data/players/2026-27.json')).status === 401);

console.log('--- inscription et confirmation');
const a = new Jar();
r = await req(a, '/api/account/signup', { body: { email: A, password: PW, displayName: 'Scout A' } });
const signupBody = await json(r);
check('inscription : 202', r.status === 202, String(r.status));
const firstLink = await nextLink(A, 0, 'email');
r = await req(a, '/api/account/login', { body: { email: A, password: PW } });
check('connexion avant confirmation : 403 email_not_confirmed', r.status === 403 && (await json(r)).code === 'email_not_confirmed');
r = await req(null, '/api/account/signup', { body: { email: A, password: PW } });
check('inscription répétée : même réponse (pas d\'énumération)', r.status === 202 && JSON.stringify(await json(r)) === JSON.stringify(signupBody));
await sleep(1500);   // délai d'envoi par adresse de Supabase Auth (1 s dans cet essai)
const beforeResend = mailsFor(A).length;
r = await req(null, '/api/account/resend', { body: { email: A } });
check('renvoi du lien : 202', r.status === 202);
const link = await nextLink(A, beforeResend, 'email');
r = await req(a, link);
check('lien de confirmation : 303 → /compte?confirme=1# (fragment vidé), session posée', r.status === 303 && r.headers.get('location') === '/compte?confirme=1#' && a.c.has('tv_at') && a.c.has('tv_rt'));
r = await req(new Jar(), link);
check('lien réutilisé : refusé', r.headers.get('location') === '/compte/connexion?lien=invalide#');
if (firstLink && firstLink !== link) { r = await req(new Jar(), firstLink); check('ancien lien (remplacé ou expiré) : refusé', r.headers.get('location') === '/compte/connexion?lien=invalide#'); }

console.log('--- compte en attente');
let me = await json(await req(a, '/api/account/me'));
check('profil créé « en attente », sans accès', me.status === 'pending' && me.appAccess === false && me.displayName === 'Scout A', JSON.stringify(me));
check('en attente : données 403', (await req(a, '/data/players/2026-27.json')).status === 403);
r = await req(a, '/', { headers: { Accept: 'text/html' } });
check('en attente : / → /compte', r.headers.get('location') === '/compte');

console.log('--- activation (outil d\'administration)');
const uuidA = admin('show', A).split(/\s+/)[0];
check('admin show : uuid', /^[0-9a-f-]{36}$/.test(uuidA));
check('admin activate', admin('activate', uuidA).includes('statut active'));
r = await req(a, '/api/account/login', { body: { email: A, password: PW } });
check('connexion après activation : accès', r.status === 200 && (await json(r)).appAccess === true);
check('membre : données 200', (await req(a, '/data/players/2026-27.json')).status === 200);
check('membre : Pronostics 403', (await req(a, '/data/forecast.json')).status === 403);
check('membre : Laboratoire 403', (await req(a, '/data/lab/experiments.json')).status === 403);
check('membre : session « member », espace s-…', (await json(await req(a, '/api/auth/session'))).role === 'member');

console.log('--- rafraîchissement (jetons de 20 s)');
const rtBefore = a.c.get('tv_rt');
await sleep(27_000);   // 20 s de validité + 5 s de tolérance d'horloge
r = await req(a, '/data/players/2026-27.json');
check('jeton expiré : rafraîchi par le serveur, accès maintenu', r.status === 200 && a.c.get('tv_rt') !== rtBefore);
const stale = a.clone();
await sleep(27_000);   // 20 s de validité + 5 s de tolérance d'horloge
const parallel = await Promise.all(Array.from({ length: 5 }, () => req(stale.clone(), '/data/players/2026-27.json').then(x => x.status)));
check('5 requêtes simultanées avec un jeton expiré : toutes servies', parallel.every(s => s === 200), parallel.join(','));
await sleep(11_000);   // au-delà du délai de réutilisation de Supabase Auth (10 s)
const reused = await req(new Jar(), '/data/players/2026-27.json', { headers: { Cookie: `tv_rt=${rtBefore}` } });
check('jeton de rafraîchissement déjà utilisé (hors délai de réutilisation) : refusé', reused.status === 401);

console.log('--- jetons altérés');
const t = a.c.get('tv_at');
check('cookie modifié : 401', (await req(null, '/data/players/2026-27.json', { headers: { Cookie: `tv_at=${t.slice(0, -6)}AAAAAA` } })).status === 401);

console.log('--- déconnexion et révocation');
// Nouvelle session : la détection de réutilisation ci-dessus a révoqué toute la famille de jetons de la précédente
r = await req(a, '/api/account/login', { body: { email: A, password: PW } });
check('nouvelle connexion', r.status === 200);
const stolen = a.clone();
// Lu avant l'essai : la réponse 401 efface aussi les cookies du jeton volé
const sid = JSON.parse(Buffer.from(stolen.c.get('tv_at').split('.')[1], 'base64url').toString()).session_id;
await req(a, '/api/auth/logout', { method: 'POST', headers: { Origin: BASE } });
check('déconnexion : cookies effacés', !a.c.has('tv_at') && !a.c.has('tv_rt'));
check('ancien jeton (volé) après déconnexion : 401', (await req(stolen, '/data/players/2026-27.json')).status === 401);
check('session supprimée de auth.sessions', execFileSync('psql', [DB, '-tAc', `select count(*) from auth.sessions where id = '${sid}'`], { encoding: 'utf8' }).trim() === '0');

console.log('--- déconnexion de tous les appareils');
const d1 = new Jar(), d2 = new Jar();
await req(d1, '/api/account/login', { body: { email: A, password: PW } });
await req(d2, '/api/account/login', { body: { email: A, password: PW } });
check('deux sessions actives', (await req(d2, '/data/players/2026-27.json')).status === 200);
await req(d1, '/api/account/logout', { body: { scope: 'global' } });
await sleep(31_000);   // cache d'état de 30 s pour les autres sessions
check('autre appareil après « tous les appareils » : 401', (await req(d2, '/data/players/2026-27.json')).status === 401);

console.log('--- mot de passe oublié');
const beforeRecover = mailsFor(A).length;
r = await req(null, '/api/account/recover', { body: { email: A } });
const recoverBody = await json(r);
check('récupération : 202', r.status === 202);
const recoveryLink = await nextLink(A, beforeRecover, 'recovery');
const ghost = 'personne@exemple.invalid';
r = await req(null, '/api/account/recover', { body: { email: ghost } });
check('récupération d\'une adresse inconnue : même réponse', r.status === 202 && JSON.stringify(await json(r)) === JSON.stringify(recoverBody));
await sleep(1500);
check('adresse inconnue : aucun e-mail envoyé', mailsFor(ghost).length === 0);
const rec = new Jar();
r = await req(rec, recoveryLink);
check('lien de récupération : → /compte/nouveau-mot-de-passe', r.headers.get('location') === '/compte/nouveau-mot-de-passe#');
r = await req(rec, '/api/account/password', { body: { password: PW2 } });
check('nouveau mot de passe enregistré', r.status === 200, String(r.status));
check('ancien mot de passe refusé', (await req(new Jar(), '/api/account/login', { body: { email: A, password: PW } })).status === 401);
const a2 = new Jar();
check('nouveau mot de passe accepté', (await req(a2, '/api/account/login', { body: { email: A, password: PW2 } })).status === 200);
r = await req(a2, '/api/account/password', { body: { password: PW } });
check('changement de mot de passe depuis une session ouverte par mot de passe : 403 recovery_required', r.status === 403 && (await json(r)).code === 'recovery_required', String(r.status));

console.log('--- propriétaire');
check('grant-owner par e-mail refusé', adminFails('grant-owner', A, '--by', 'essai'));
check('grant-owner par uuid', admin('grant-owner', uuidA, '--by', 'essai local').includes('PROPRIÉTAIRE'));
const o = new Jar();
await req(o, '/api/account/login', { body: { email: A, password: PW2 } });
check('propriétaire : Pronostics 200', (await req(o, '/data/forecast.json')).status === 200);
check('propriétaire : Laboratoire 200', (await req(o, '/data/lab/experiments.json')).status === 200);
check('propriétaire : rôle owner', (await json(await req(o, '/api/auth/session'))).role === 'owner');

console.log('--- second compte : isolation');
const b = new Jar();
await req(b, '/api/account/signup', { body: { email: B, password: PW } });
const linkB = await nextLink(B, 0, 'email');
await req(b, linkB);
const uuidB = admin('show', B).split(/\s+/)[0];
check('second propriétaire refusé (un seul)', adminFails('grant-owner', uuidB, '--by', 'essai'));
admin('activate', uuidB);
await req(b, '/api/account/login', { body: { email: B, password: PW } });
const sA = await json(await req(o, '/api/auth/session'));
const sB = await json(await req(b, '/api/auth/session'));
check('espaces de stockage distincts', sA.storageNamespace !== sB.storageNamespace && sA.storageNamespace.startsWith('s-') && sB.storageNamespace.startsWith('s-'));
check('B : Pronostics 403', (await req(b, '/data/forecast.json')).status === 403);
const meB = await json(await req(b, '/api/account/profile', { body: { displayName: 'Scout B', userId: uuidA } }));
check('profil : seul le compte connecté est modifié', meB.displayName === 'Scout B' && (await json(await req(o, '/api/account/me'))).displayName === 'Scout A');

console.log('--- comptes historiques en mode supabase');
check('connexion par identifiant : 410', (await req(null, '/api/auth/login', { body: { username: 'proprietaire-local', password: 'x' } })).status === 410);

console.log(failures ? `\n${failures} vérification(s) en échec.` : '\nToutes les vérifications de bout en bout sont passées.');
process.exit(failures ? 1 : 0);
