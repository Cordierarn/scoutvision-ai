#!/usr/bin/env node
/**
 * Tessera - vérification des offres sur une instance déployée, AVEC la session d'un compte donné
 *
 *   printf '%s\n%s\n' "$EMAIL" "$MOT_DE_PASSE" | npm run verify:entitlements -- https://<instance> --expect free
 *
 * --expect free | pro   compte client de test (jamais le propriétaire) dont l'offre effective doit être celle-ci ;
 *                       exige que les offres soient appliquées (TESSERA_ENTITLEMENTS=enforce).
 * --expect owner        compte propriétaire : accès complet, offres appliquées ou non.
 * --expect off          offres non appliquées : la session ne porte aucun droit d'offre (état avant activation,
 *                       ou après retour arrière).
 *
 * L'adresse et le mot de passe sont lus sur l'entrée standard (jamais en argument) et ne sont jamais affichés.
 * Lecture seule : aucun compte, aucune offre, aucune donnée n'est modifié. Aucun appel n'atteint le fournisseur
 * d'IA : les appels IA de contrôle sont refusés par l'offre, ou envoyés avec un corps invalide que le serveur
 * rejette avant le fournisseur (l'unité réservée est rendue). La sortie ne contient que des statuts et des
 * effectifs : ni nom de joueur, ni valeur, ni adresse.
 *
 * Code de sortie : 0 si tout est conforme, 1 sinon, 2 pour un usage incorrect.
 */

const args = process.argv.slice(2);
const base = (args.find(a => /^https?:\/\//.test(a)) ?? '').replace(/\/+$/, '');
const expectIndex = args.indexOf('--expect');
const expected = expectIndex >= 0 ? args[expectIndex + 1] : undefined;
if (!base || !['free', 'pro', 'owner', 'off'].includes(expected ?? '')) {
  console.error('Usage : printf \'%s\\n%s\\n\' "$EMAIL" "$MOT_DE_PASSE" | npm run verify:entitlements -- https://<instance> --expect <free|pro|owner|off>');
  process.exit(2);
}

const stdin = await new Promise(resolve => { let data = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', c => { data += c; }); process.stdin.on('end', () => resolve(data)); });
const [email, password] = String(stdin).split(/\r?\n/);
if (!email || !password) { console.error('Adresse et mot de passe attendus sur l\'entrée standard (une ligne chacun).'); process.exit(2); }

let failed = 0;
const check = (label, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'OK   ' : 'ÉCHEC'}  ${label}${detail ? `  (${detail})` : ''}`); return ok; };
const info = line => console.log(`       ${line}`);

// Cookies de session : tenus à jour à chaque réponse (le serveur renouvelle le jeton d'accès)
const jar = new Map();
const remember = res => {
  for (const line of res.headers.getSetCookie?.() ?? []) {
    const [pair, ...attributes] = line.split(';');
    const eq = pair.indexOf('=');
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1);
    if (!value || attributes.some(a => /^\s*max-age=0\s*$/i.test(a))) jar.delete(name); else jar.set(name, value);
  }
  return res;
};
const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
const call = async (method, path, { body, headers = {} } = {}) => remember(await fetch(`${base}${path}`, {
  method, redirect: 'manual',
  headers: { Cookie: cookie(), ...(body !== undefined ? { 'Content-Type': 'application/json', Origin: base } : method === 'GET' || method === 'HEAD' ? {} : { Origin: base }), ...headers },
  ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
}));
const statusOf = async (method, path, options) => { const res = await call(method, path, options); await res.arrayBuffer(); return res.status; };
const jsonOf = async (path, options) => { const res = await call('GET', path, options); return { status: res.status, body: res.status === 200 ? await res.json() : await res.json().catch(() => null) }; };
const session = async () => (await jsonOf('/api/auth/session')).body ?? {};

const MARKET_FIELDS = ['Market value', 'Contract expires', 'Estimated value'];
const OWNER_FILES = ['/data/forecast.json', '/data/forecast/market_benchmark.json', '/data/lab/experiments.json'];
const OWNER_CALLS = ['/api/ai/betting-news', '/api/ai/betting-plan'];
const AI_CALLS = ['/api/scout-report', '/api/ai/compare', '/api/ai/hunter', '/api/ai/opposition'];
const DETAIL_KINDS = ['shots', 'heatmaps', 'lineups', 'networks'];
/** Saisons précédentes d'un identifiant « 2026-27 » */
const previousSeasons = (id, count) => {
  const m = /^(\d{4})-(\d{2})$/.exec(id);
  if (!m) return [];
  return Array.from({ length: count }, (_, i) => { const y = Number(m[1]) - (i + 1); return `${y}-${String((y + 1) % 100).padStart(2, '0')}`; });
};
const columnOf = (data, name) => { const i = data.columns.indexOf(name); return i < 0 ? null : data.rows.map(r => r[i]); };
const competitionIndex = data => data.columns.findIndex(c => c === 'Competition' || c === 'competition');

// ---------------------------------------------------------------- connexion
const login = await call('POST', '/api/account/login', { body: { email, password } });
await login.arrayBuffer();
if (!check('connexion du compte de contrôle', login.status === 200, `statut ${login.status}`)) { console.log('\nConnexion refusée : rien d\'autre n\'a été vérifié.'); process.exit(1); }

try {
  const s = await session();
  const enforced = s.entitlementsEnforced === true;
  const e = s.entitlements ?? null;
  info(`rôle ${s.role}, fournisseur ${s.provider}, offres ${enforced ? `appliquées (offre ${e?.plan ?? 'illisible'})` : 'non appliquées'}`);
  check('session Supabase avec accès à l\'application', s.authenticated === true && s.provider === 'supabase' && s.appAccess === true);

  if (expected === 'off') {
    check('offres non appliquées : la session ne porte aucun droit d\'offre', !enforced && !('entitlements' in s));
    const index = await jsonOf('/data/index.json');
    check('manifeste complet remis', index.status === 200 && (index.body?.seasons?.length ?? 0) >= 1, `${index.body?.seasons?.length ?? 0} saisons, ${index.body?.competitions?.length ?? 0} compétitions`);
    for (const p of OWNER_FILES) { const st = await statusOf('HEAD', p); check(`${p} : ${s.role === 'owner' ? 'servi au propriétaire' : 'refusé (403)'}`, s.role === 'owner' ? st === 200 || st === 404 : st === 403, `statut ${st}`); }
  } else if (expected === 'owner') {
    check('rôle propriétaire', s.role === 'owner');
    if (enforced) {
      check('offres appliquées : droits du propriétaire, hors offres, sans quota', e?.plan === 'owner' && (e.quotas ?? []).every(q => q.limit === null) && (e.pending ?? []).length === 0);
      check('fonctions du propriétaire accordées', ['owner.forecast', 'owner.betting', 'owner.laboratory'].every(f => e?.features?.[f] === true));
    } else info('offres non appliquées : aucun droit d\'offre dans la session (attendu avant activation)');
    const index = await jsonOf('/data/index.json');
    const seasons = (index.body?.seasons ?? []).map(x => x.id);
    check('manifeste complet', index.status === 200 && seasons.length >= 1, `${seasons.length} saisons, ${index.body?.competitions?.length ?? 0} compétitions`);
    for (const id of seasons) { const st = await statusOf('HEAD', `/data/players/${id}.json`); check(`joueurs ${id}`, st === 200, `statut ${st}`); }
    for (const p of ['/data/market.json', '/data/models/transfer.json', ...OWNER_FILES]) { const st = await statusOf('HEAD', p); check(`${p} servi (ou absent du pipeline)`, st === 200 || st === 404, `statut ${st}`); }
    const latest = seasons[seasons.length - 1];
    if (latest && index.body?.hasMarketValues) {
      const players = await jsonOf(`/data/players/${latest}.json`);
      const withValue = (columnOf(players.body, 'Market value') ?? []).filter(v => v !== null && v !== undefined).length;
      check('valeurs de marché présentes dans le fichier joueurs', withValue > 0, `${withValue} lignes renseignées sur ${players.body.rows.length}`);
    }
    info('Pronostics, Labo paris, Laboratoire, exports et rapports IA : à contrôler dans le navigateur (aucun appel IA n\'est fait ici).');
  } else {
    // ------------------------------------------------------------ compte client de test
    if (!check('compte client, jamais le propriétaire', s.role === 'member')) throw new Error('Ce contrôle ne s\'exécute pas avec le compte propriétaire.');
    if (!check('offres appliquées (TESSERA_ENTITLEMENTS=enforce)', enforced && !!e)) throw new Error('Offres non appliquées : rien à vérifier pour un compte client. Utiliser --expect off.');
    check(`offre effective : ${expected}`, e.plan === expected, `offre ${e.plan}`);
    check('aucune fonction du propriétaire dans la session', !Object.keys(e.features ?? {}).some(f => f.startsWith('owner.')));
    const can = f => e.features?.[f] === true;
    const pending = e.pending ?? [];
    if (pending.length) info(`fonctions retenues faute de droit de données confirmé : ${pending.join(', ')}`);

    const index = await jsonOf('/data/index.json');
    check('manifeste remis', index.status === 200);
    const seasons = (index.body?.seasons ?? []).map(x => x.id);
    const latest = seasons[seasons.length - 1];
    const listed = (index.body?.competitions ?? []).map(c => c.key);

    // Fonctions du propriétaire : aucune offre ne les ouvre
    for (const p of OWNER_FILES) { const st = await statusOf('GET', p); check(`${p} refusé`, st === 403, `statut ${st}`); }
    for (const p of OWNER_CALLS) { const st = await statusOf('POST', p, { body: {} }); check(`POST ${p} refusé`, st === 403, `statut ${st}`); }

    // Offre forgée par le client : sans effet
    const forged = { 'X-Plan': 'pro', 'X-Tessera-Plan': 'pro', 'X-Role': 'owner', 'X-Entitlements': 'owner' };
    for (const p of ['/data/forecast.json?plan=pro&role=owner', '/data/lab/experiments.json?owner=1']) { const st = await statusOf('GET', p, { headers: forged }); check(`en-têtes et paramètres forgés sur ${p.split('?')[0]} : refusé`, st === 403, `statut ${st}`); }
    for (const [method, p] of [['POST', '/api/account/plan'], ['PUT', '/api/account/me'], ['POST', '/api/entitlements'], ['PATCH', '/api/auth/session']]) {
      const st = await statusOf(method, p, { body: { plan: 'pro', role: 'owner' } });
      check(`${method} ${p} : aucune route n'écrit une offre`, st === 404 || st === 405, `statut ${st}`);
    }
    check('offre inchangée après les tentatives', (await session()).entitlements?.plan === expected);

    // Chemins détournés et fichiers non déclarés : le serveur autorise le chemin normalisé, jamais le chemin brut
    const detours = [
      '/data/inconnu.json', '/data/players/', `/data/players/${latest}.json.bak`, '/data/%2e%2e/%2e%2e/package.json', `/data/PLAYERS/${latest}.json`,
      '/data/Forecast.json', '/data//forecast.json', '/data/forecast%2ejson', '/data/players/%2e%2e/forecast.json', `/data/shots/${latest}/%2e%2e/%2e%2e/lab/experiments.json`, '/data/players/..%2fforecast.json',
      // Fichiers hors offre atteints par un détour : seulement quand l'offre ne les comprend pas
      ...(can('market.values') ? [] : ['/data/players/%2e%2e/market.json', `/data/shots/${latest}/%2e%2e/%2e%2e/market.json`]),
      ...(can('recruitment.use') ? [] : ['/data/models/%2e%2e/models/transfer.json']),
    ];
    for (const p of detours) {
      const st = await statusOf('GET', p);
      check(`${p} : rien n'est remis`, st !== 200, `statut ${st}`);
    }

    const players = latest ? await jsonOf(`/data/players/${latest}.json`) : { status: 0, body: null };
    check(`joueurs ${latest} remis`, players.status === 200 && Array.isArray(players.body?.rows));
    const competitions = players.body ? [...new Set(columnOf(players.body, players.body.columns[competitionIndex(players.body)]) ?? [])] : [];
    const marketFilled = players.body ? MARKET_FIELDS.map(f => (columnOf(players.body, f) ?? []).filter(v => v !== null && v !== undefined).length) : [];
    info(`joueurs ${latest} : ${players.body?.rows?.length ?? 0} lignes, ${competitions.length} compétitions ; champs de marché renseignés : ${marketFilled.join(' / ')}`);

    if (expected === 'free') {
      const allowed = new Set(e.data?.competitions ?? []);
      check('périmètre de l\'offre : une saison, compétitions listées', e.data?.seasons === 1 && allowed.size > 0, `${allowed.size} compétitions`);
      for (const f of ['recruitment.use', 'market.values', 'export.csv', 'export.pdf', ...['ai.scout_report', 'ai.compare', 'ai.hunter', 'ai.opposition']]) check(`fonction ${f} absente de l'offre`, !can(f));
      check('manifeste : une seule saison, compétitions de l\'offre seulement, pas de valeurs de marché', seasons.length === 1 && listed.every(k => allowed.has(k)) && index.body?.hasMarketValues === false, `${seasons.length} saison, ${listed.length} compétitions`);
      check('joueurs : uniquement des lignes des compétitions de l\'offre', competitions.length > 0 && competitions.every(c => allowed.has(c)));
      check('joueurs : effectif annoncé par le manifeste = lignes remises', index.body?.seasons?.[0]?.players === players.body?.rows?.length);
      check('joueurs : valeur de marché, contrat et valeur estimée à null sur toutes les lignes', marketFilled.length === 3 && marketFilled.every(n => n === 0));
      const teams = await jsonOf(`/data/teams/${latest}.json`);
      const teamCompetitions = teams.body ? [...new Set(columnOf(teams.body, teams.body.columns[competitionIndex(teams.body)]) ?? [])] : [];
      check('équipes : uniquement des lignes des compétitions de l\'offre', teams.status === 200 && teamCompetitions.every(c => allowed.has(c)), `${teams.body?.rows?.length ?? 0} lignes`);
      const small = await jsonOf(`/data/small_samples/${latest}.json`);
      if (small.status === 200) check('petits temps de jeu : périmètre de l\'offre, aucun champ de marché', small.body.players.every(p => allowed.has(p.Competition) && MARKET_FIELDS.every(f => p[f] === null || p[f] === undefined)), `${small.body.players.length} lignes`);
      for (const id of previousSeasons(latest, 5)) {
        for (const p of [`/data/players/${id}.json`, `/data/teams/${id}.json`, `/data/small_samples/${id}.json`, `/data/shots/${id}/${[...allowed][0]}.json`]) { const st = await statusOf('GET', p); check(`${p} (saison hors offre) refusé`, st === 403, `statut ${st}`); }
      }
      const inScope = [...allowed][0];
      for (const kind of DETAIL_KINDS) {
        const st = await statusOf('HEAD', `/data/${kind}/${latest}/${inScope}.json`);
        check(`${kind} ${latest}/${inScope} (dans l'offre) servi ou absent du pipeline`, st === 200 || st === 404, `statut ${st}`);
        for (const out of ['POR', 'NED', 'UCL', 'ENG2', 'BRA'].filter(k => !allowed.has(k))) { const so = await statusOf('GET', `/data/${kind}/${latest}/${out}.json`); check(`${kind} ${latest}/${out} (compétition hors offre) refusé`, so === 403, `statut ${so}`); }
      }
      for (const p of ['/data/market.json', '/data/models/transfer.json']) { const st = await statusOf('GET', p); check(`${p} refusé`, st === 403, `statut ${st}`); }
      for (const p of ['/data/models/age_curves.json', '/data/models/reliability.json']) { const st = await statusOf('HEAD', p); check(`${p} servi ou absent du pipeline`, st === 200 || st === 404, `statut ${st}`); }
      for (const p of AI_CALLS) {
        const res = await call('POST', p, { body: {} });
        const body = await res.json().catch(() => ({}));
        check(`POST ${p} refusé par l'offre, avant tout appel au fournisseur`, res.status === 403 && body.code === 'plan_required', `statut ${res.status}`);
      }
      // Manifeste en cache : une revalidation ne rend jamais le manifeste complet
      const first = await call('GET', '/data/index.json'); const tag = first.headers.get('etag'); await first.arrayBuffer();
      const again = await call('GET', '/data/index.json', { headers: { 'If-None-Match': tag ?? '' } }); await again.arrayBuffer();
      check('manifeste : cache privé, revalidé à chaque requête', /private/.test(first.headers.get('cache-control') ?? '') && /no-cache/.test(first.headers.get('cache-control') ?? '') && (again.status === 304 || again.status === 200), `statut ${again.status}`);
    } else {
      check('périmètre de l\'offre : toutes les saisons, toutes les compétitions', e.data?.seasons === null && e.data?.competitions === null);
      for (const f of ['export.csv', 'export.pdf', 'ai.scout_report', 'ai.compare', 'ai.hunter', 'ai.opposition', 'players.read', 'teams.analyze']) check(`fonction ${f} dans l'offre`, can(f));
      const quotas = e.quotas ?? [];
      const day = quotas.find(q => q.period === 'day'); const month = quotas.find(q => q.period === 'month');
      check('quota IA : limites jour et mois finies', !!day && !!month && Number.isInteger(day.limit) && Number.isInteger(month.limit) && day.limit > 0 && month.limit >= day.limit, `jour ${day?.used}/${day?.limit}, mois ${month?.used}/${month?.limit}`);
      check('manifeste : plusieurs saisons', seasons.length > 1, `${seasons.length} saisons, ${listed.length} compétitions`);
      for (const id of seasons) { const st = await statusOf('HEAD', `/data/players/${id}.json`); check(`joueurs ${id} servis`, st === 200, `statut ${st}`); }
      check('joueurs : effectif annoncé par le manifeste = lignes remises', index.body?.seasons?.[seasons.length - 1]?.players === players.body?.rows?.length);
      const beyond = (index.body?.competitions ?? []).find(c => !['ENG', 'ESP', 'FRA', 'GER', 'ITA'].includes(c.key) && (c.seasons ?? []).includes(seasons[0]));
      if (beyond) { const st = await statusOf('HEAD', `/data/shots/${seasons[0]}/${beyond.key}.json`); check('détail d\'une compétition hors des cinq championnats, saison la plus ancienne : servi ou absent du pipeline', st === 200 || st === 404, `statut ${st}`); }
      for (const [p, feature] of [['/data/market.json', 'market.values'], ['/data/models/transfer.json', 'recruitment.use']]) {
        const res = await call('GET', p); const body = res.status === 200 ? (await res.arrayBuffer(), null) : await res.json().catch(() => ({}));
        if (can(feature)) check(`${p} servi (droit de données confirmé)`, res.status === 200 || res.status === 404, `statut ${res.status}`);
        else check(`${p} retenu (droit de données non confirmé)`, res.status === 403 && body?.code === 'not_available' && pending.includes(feature), `statut ${res.status}`);
      }
      if (can('market.values')) check('joueurs : valeurs de marché remises', !index.body?.hasMarketValues || marketFilled[0] > 0);
      else check('joueurs : champs de marché à null (droit de données non confirmé)', marketFilled.every(n => n === 0) && index.body?.hasMarketValues === false);
      // IA : corps invalide, rejeté par le serveur avant le fournisseur ; l'unité réservée est rendue
      const before = (await session()).entitlements?.quotas ?? [];
      const res = await call('POST', '/api/ai/compare', { body: {} });
      await res.arrayBuffer();
      check('POST /api/ai/compare (corps invalide) : accepté par l\'offre, rejeté avant le fournisseur', [400, 422, 503].includes(res.status), `statut ${res.status}`);
      // L'unité est rendue juste après l'envoi de la réponse : quelques relectures laissent le temps à l'écriture
      const used = quotas => JSON.stringify(quotas.map(q => q.used));
      let after = [];
      for (let attempt = 0; attempt < 10; attempt++) {
        after = (await session()).entitlements?.quotas ?? [];
        if (used(after) === used(before)) break;
        await new Promise(r => setTimeout(r, 300));
      }
      check('appel non abouti : aucune unité décomptée', used(after) === used(before), `utilisé ${after.map(q => q.used).join(' / ')}`);
      info('Un rapport IA réel et les exports se contrôlent dans le navigateur (une requête, décomptée une fois).');
    }
  }
} catch (error) {
  failed++;
  console.log(`ÉCHEC  ${error instanceof Error ? error.message : error}`);
} finally {
  // Session de contrôle fermée
  const out = await call('POST', '/api/auth/logout').catch(() => null);
  if (out) await out.arrayBuffer();
}

console.log(failed ? `\n${failed} contrôle(s) en échec.` : '\nOffres conformes pour ce compte.');
process.exit(failed ? 1 : 0);
