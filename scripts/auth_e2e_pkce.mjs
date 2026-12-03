#!/usr/bin/env node
/**
 * Tessera - essai de bout en bout des liens envoyés avec les modèles d'e-mail PAR DÉFAUT de Supabase Auth
 * ({{ .ConfirmationURL }} vers /verify, flux PKCE dont le vérificateur reste sur le serveur Tessera).
 * Tessera (build de production, http://localhost:4173) + Supabase Auth réel lancé en local SANS modèle
 * personnalisé + boîte SMTP locale qui écrit des fichiers .eml. Jamais contre la production : comptes fictifs
 * (@exemple.invalid), et l'essai vieillit lui-même des lignes de auth.flow_state et auth.users.
 * Mise en place : docs/authentication.md (Testing).
 *
 *   1. Tessera en TESSERA_AUTH_MODE=supabase, TESSERA_SIGNUP=open :
 *      DATABASE_URL=postgres://…/base_locale SUPABASE_PUBLISHABLE_KEY=… node scripts/auth_e2e_pkce.mjs <dossier des e-mails>
 *   2. Puis Tessera en TESSERA_AUTH_MODE=supabase_test (même base, mêmes comptes) :
 *      … node scripts/auth_e2e_pkce.mjs <dossier des e-mails> supabase_test
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';

const BASE = 'http://localhost:4173';
const MAIL = process.argv[2];
const PHASE = process.argv[3] ?? 'supabase';
const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DB = process.env.DATABASE_URL;
// Garde-fou : base locale uniquement (jamais un projet Supabase distant ni la production)
if (!DB || !/^postgres(ql)?:\/\/[^@]*@(127\.0\.0\.1|localhost)(:\d+)?\//.test(DB)) { console.error('DATABASE_URL locale (127.0.0.1 ou localhost) exigée.'); process.exit(2); }
const sql = postgres(DB, { max: 1, onnotice: () => {} });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (label, ok, detail = '') => { console.log(`${ok ? 'OK   ' : 'ÉCHEC'}  ${label}${detail ? `  (${detail})` : ''}`); if (!ok) failures++; };
const TOKENISH = /access_token|refresh_token|provider_token|eyJ[A-Za-z0-9_-]{10,}/;
const seenLocations = [];

class Jar {
  constructor() { this.c = new Map(); }
  apply(res) { for (const s of res.headers.getSetCookie()) { const [p] = s.split(';'); const i = p.indexOf('='); const k = p.slice(0, i); if (/Max-Age=0\b/.test(s)) this.c.delete(k); else this.c.set(k, p.slice(i + 1)); } }
  header() { return [...this.c].map(([k, v]) => `${k}=${v}`).join('; '); }
}
async function req(jar, url, { body, headers = {} } = {}) {
  const res = await fetch(url.startsWith('http') ? url : `${BASE}${url}`, {
    method: body ? 'POST' : 'GET', redirect: 'manual',
    headers: { ...(jar ? { Cookie: jar.header() } : {}), ...(body ? { 'Content-Type': 'application/json', Origin: BASE } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  jar?.apply(res);
  const loc = res.headers.get('location');
  if (loc) seenLocations.push(loc);
  return res;
}
const json = async r => { try { return await r.json(); } catch { return {}; } };
const mailsFor = email => readdirSync(MAIL).filter(f => f.endsWith(`-${email}.eml`)).sort();
async function nextLink(email, before, type) {
  for (let i = 0; i < 50; i++) {
    const files = mailsFor(email);
    if (files.length > before) {
      const raw = readFileSync(path.join(MAIL, files.at(-1)), 'utf8').replace(/=\r?\n/g, '').replace(/=3D/g, '=');
      const m = raw.match(/href="([^"]+)"/);
      const link = m?.[1].replace(/&amp;/g, '&');
      const u = link ? new URL(link) : null;
      const ok = !!u && u.origin === 'http://127.0.0.1:9999' && u.pathname === '/verify' && u.searchParams.get('type') === type
        && /^pkce_/.test(u.searchParams.get('token') ?? '') && /^http:\/\/localhost:4173\/auth\/confirm\?f=[A-Za-z0-9_-]{43}$/.test(u.searchParams.get('redirect_to') ?? '');
      check(`e-mail « ${type} » (modèle par défaut) : lien /verify, jeton pkce_, retour /auth/confirm?f=…`, ok);
      check('  le lien ne porte ni token_hash ni jeton de session', !!link && !/token_hash|access_token|refresh_token/.test(link));
      return link;
    }
    await sleep(200);
  }
  check(`e-mail « ${type} » reçu`, false); return null;
}
/** Clic dans la messagerie : /verify (Supabase) puis le rappel Tessera ; renvoie la réponse du rappel */
async function click(jar, link) {
  const v = await req(null, link);
  const loc = v.headers.get('location') ?? '';
  const u = loc ? new URL(loc) : null;
  check('  /verify redirige vers le rappel Tessera (?code=…&f=…), sans jeton dans l\'URL ni le fragment', v.status === 303 && u?.origin === BASE && u.pathname === '/auth/confirm'
    && /^[A-Za-z0-9_-]{43}$/.test(u.searchParams.get('f') ?? '') && !!u.searchParams.get('code') && !TOKENISH.test(loc), `${v.status}`);
  return { verify: loc, res: await req(jar, loc.split('#')[0]) };
}
const admin = (...args) => execFileSync('node', ['dist-server/admin.js', ...args], { cwd: REPO, env: process.env, encoding: 'utf8' }).trim();
const flowRows = async () => (await sql`select count(*)::int as n from tessera.auth_flows`)[0].n;
const ageFlowState = async email => sql`update auth.flow_state set created_at = created_at - interval '10 minutes'
  where user_id = (select id from auth.users where email = ${email})`;

const A = 'pkce.a@exemple.invalid', B = 'pkce.b@exemple.invalid', PW = 'Mot2passe-essai-local', PW2 = 'Nouveau-mot2passe-essai';

if (PHASE === 'supabase') {
  console.log('--- inscription, lien de confirmation par défaut');
  const a = new Jar();
  let r = await req(a, '/api/account/signup', { body: { email: A, password: PW, displayName: 'Scout PKCE' } });
  check('inscription : 202', r.status === 202, String(r.status));
  const link = await nextLink(A, 0, 'signup');
  const payloads = await sql`select payload from tessera.auth_flows`;
  check('flux enregistré, vérificateur chiffré (aucune clé du SDK en clair)', payloads.length === 1 && !/verifier|tessera-/.test(payloads[0].payload));
  const { verify, res } = await click(a, link);
  check('rappel : 303 vers /compte?confirme=1#', res.status === 303 && res.headers.get('location') === '/compte?confirme=1#', res.headers.get('location'));
  check('rappel : cookies HttpOnly SameSite=Lax', res.headers.getSetCookie().length === 2 && res.headers.getSetCookie().every(c => /HttpOnly; SameSite=Lax/.test(c)));
  check('rappel : Referrer-Policy no-referrer', res.headers.get('referrer-policy') === 'no-referrer');
  r = await req(a, '/api/account/me');
  const me = await json(r);
  check('session établie : compte confirmé, en attente, sans accès', me.authenticated === true && me.status === 'pending' && me.appAccess === false, JSON.stringify({ s: me.status, a: me.appAccess }));
  check('flux consommé (table vide)', await flowRows() === 0);

  console.log('--- rejeu');
  r = await req(null, link);
  const replayLoc = r.headers.get('location') ?? '';
  check('lien /verify rejoué : Supabase renvoie une erreur', r.status === 303 && /error_code=/.test(replayLoc) && !TOKENISH.test(replayLoc));
  r = await req(new Jar(), replayLoc.split('#')[0]);
  check('  rappel avec erreur : lien invalide, aucun cookie', /^\/compte\/connexion\?lien=(invalide|utilise)#$/.test(r.headers.get('location') ?? '') && r.headers.getSetCookie().length === 0, r.headers.get('location'));
  r = await req(new Jar(), verify.split('#')[0]);
  check('rappel Tessera rejoué (même f et code) : « déjà utilisé », aucun cookie', r.headers.get('location') === '/compte/connexion?lien=utilise#' && r.headers.getSetCookie().length === 0);
  const code = new URL(verify).searchParams.get('code');
  r = await req(new Jar(), `/auth/confirm?f=${'Z'.repeat(43)}&code=${code}`);
  check('code valide avec un identifiant de flux forgé : refusé', r.headers.get('location') === '/compte/connexion?lien=utilise#' && r.headers.getSetCookie().length === 0);
  r = await fetch('http://127.0.0.1:9999/token?grant_type=pkce', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: process.env.SUPABASE_PUBLISHABLE_KEY }, body: JSON.stringify({ auth_code: code, code_verifier: 'x'.repeat(50) }) });
  check('code échangé directement chez Supabase sans le vérificateur : refusé', r.status >= 400, String(r.status));

  console.log('--- rafraîchissement de session (jeton d\'accès de 20 s)');
  await sleep(27_000);   // 20 s de validité + 5 s de tolérance d'horloge
  const before = a.c.get('tv_at');
  r = await req(a, '/api/account/me');
  const after = await json(r);
  check('après expiration du jeton d\'accès : toujours connecté, cookie renouvelé', after.authenticated === true && a.c.get('tv_at') !== before,
    JSON.stringify({ statut: r.status, auth: after.authenticated, renouvele: a.c.get('tv_at') !== before, cookies: [...a.c.keys()] }));

  console.log('--- récupération du mot de passe');
  r = await req(a, '/api/account/logout', { body: {} });
  const rc = new Jar();
  const n = mailsFor(A).length;
  r = await req(rc, '/api/account/recover', { body: { email: A } });
  check('demande de récupération : 202', r.status === 202);
  const rlink = await nextLink(A, n, 'recovery');
  const rec = await click(rc, rlink);
  check('rappel : 303 vers /compte/nouveau-mot-de-passe#', rec.res.headers.get('location') === '/compte/nouveau-mot-de-passe#', rec.res.headers.get('location'));
  const amr = JSON.parse(Buffer.from(rc.c.get('tv_at').split('.')[1], 'base64url').toString()).amr ?? [];
  check('session de récupération : méthode « recovery » datée dans le jeton (amr)', amr.some(a => a.method === 'recovery' && a.timestamp > 0), JSON.stringify(amr.map(a => a.method)));
  r = await req(rc, '/api/account/password', { body: { password: PW2 } });
  check('nouveau mot de passe enregistré, autres sessions révoquées', r.status === 200 && (await json(r)).otherSessionsRevoked === true, String(r.status));
  check('connexion avec l\'ancien mot de passe : refusée', (await req(new Jar(), '/api/account/login', { body: { email: A, password: PW } })).status === 401);
  const pwd = new Jar();
  check('connexion avec le nouveau : acceptée', (await req(pwd, '/api/account/login', { body: { email: A, password: PW2 } })).status === 200);
  r = await req(pwd, '/api/account/password', { body: { password: PW } });
  check('changement de mot de passe depuis une session ouverte par mot de passe : 403 recovery_required', r.status === 403 && (await json(r)).code === 'recovery_required', String(r.status));
  check('  l\'ancien mot de passe n\'a pas été rétabli', (await req(new Jar(), '/api/account/login', { body: { email: A, password: PW } })).status === 401);

  console.log('--- récupération ouverte après 5 minutes (flux expiré chez Supabase)');
  await sleep(1100);
  let m = mailsFor(A).length;
  await req(new Jar(), '/api/account/recover', { body: { email: A } });
  const late = await nextLink(A, m, 'recovery');
  await ageFlowState(A);
  const lr = await click(new Jar(), late);
  check('rappel : « mot de passe oublié » avec lien expiré, aucun cookie', lr.res.headers.get('location') === '/compte/mot-de-passe-oublie?lien=expire#' && lr.res.headers.getSetCookie().length === 0, lr.res.headers.get('location'));

  console.log('--- lien de récupération dont le jeton a expiré (otp_expired)');
  await sleep(1100);
  m = mailsFor(A).length;
  await req(new Jar(), '/api/account/recover', { body: { email: A } });
  const dead = await nextLink(A, m, 'recovery');
  await sql`update auth.users set recovery_sent_at = recovery_sent_at - interval '2 days' where email = ${A}`;
  r = await req(null, dead);
  const deadLoc = r.headers.get('location') ?? '';
  check('/verify : erreur otp_expired', /error_code=otp_expired/.test(deadLoc));
  r = await req(new Jar(), deadLoc.split('#')[0]);
  check('  rappel : « mot de passe oublié » avec lien expiré, flux retiré', r.headers.get('location') === '/compte/mot-de-passe-oublie?lien=expire#' && await flowRows() === 0, r.headers.get('location'));

  console.log('--- confirmation ouverte après 5 minutes');
  const b = new Jar();
  await req(b, '/api/account/signup', { body: { email: B, password: PW } });
  const blink = await nextLink(B, 0, 'signup');
  await ageFlowState(B);
  const bl = await click(b, blink);
  check('rappel : adresse confirmée, invitation à se connecter, aucun cookie', bl.res.headers.get('location') === '/compte/connexion?confirme=1#' && bl.res.headers.getSetCookie().length === 0, bl.res.headers.get('location'));
  check('  connexion ensuite : acceptée (adresse confirmée)', (await req(new Jar(), '/api/account/login', { body: { email: B, password: PW } })).status === 200);

  console.log('--- renvoi du lien de confirmation');
  const C = 'pkce.c@exemple.invalid';
  await req(new Jar(), '/api/account/signup', { body: { email: C, password: PW } });
  const c1 = await nextLink(C, 0, 'signup');
  await sleep(1100);
  r = await req(new Jar(), '/api/account/resend', { body: { email: C } });
  check('renvoi : 202', r.status === 202);
  const c2 = await nextLink(C, 1, 'signup');
  check('  nouveau lien, nouvel identifiant de flux', new URL(c1).searchParams.get('redirect_to') !== new URL(c2).searchParams.get('redirect_to'));
  const cl = await click(new Jar(), c2);
  check('  le nouveau lien ouvre la session', cl.res.headers.get('location') === '/compte?confirme=1#');
} else {
  console.log('--- mode supabase_test : propriétaire passé par un lien de récupération');
  const [{ id }] = await sql`select id::text from auth.users where email = ${A}`;
  admin('activate', id);
  admin('grant-owner', id, '--by', 'essai-local');
  const o = new Jar();
  const m = mailsFor(A).length;
  await req(o, '/api/account/recover', { body: { email: A } });
  const link = await nextLink(A, m, 'recovery');
  const { res } = await click(o, link);
  check('rappel : /compte/nouveau-mot-de-passe#', res.headers.get('location') === '/compte/nouveau-mot-de-passe#');
  const me = await json(await req(o, '/api/account/me'));
  check('compte connecté, propriétaire, sans accès à l\'application', me.authenticated === true && me.owner === true && me.appAccess === false, JSON.stringify({ o: me.owner, a: me.appAccess, id: !!id }));
  for (const p of ['/data/index.json', '/data/players/2026-27.json', '/data/forecast.json', '/data/lab/experiments.json', '/cdn/images/players/test.webp']) {
    check(`  ${p} : 401`, (await req(o, p)).status === 401);
  }
  const root = await req(o, '/', { headers: { Accept: 'text/html' } });
  check('  / : pas d\'application servie', root.status === 302);
}

check('aucune redirection observée ne porte de jeton de session', seenLocations.every(l => !TOKENISH.test(l)), `${seenLocations.length} redirections`);
await sql.end();
console.log(failures ? `\n${failures} échec(s).` : '\nTout est conforme.');
process.exit(failures ? 1 : 0);
