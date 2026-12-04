/** Modèles de communication réutilisables (SVG et HTML), générés depuis les jetons et le logo. */
import { contrast } from './color';
import { horizontalParts, symbolGroup, INK } from './logo';
import { MONO, SANS, SERIF, Theme, esc, measuredBar, tessellation, text, PROFILE } from './viz';

const doc = (w: number, h: number, body: string, title: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">\n<title>${esc(title)}</title>\n<!-- Modèle Tessera. Champs modifiables : éléments id="field-*". Polices : Newsreader, IBM Plex Sans, IBM Plex Mono (SIL OFL). -->\n${body}\n</svg>\n`;
const field = (id: string, s: string) => `<g id="field-${id}">${s}</g>`;
/** Logo horizontal placé avec la hauteur du T voulue. */
export function logoAt(x: number, y: number, h: number, ink: keyof typeof INK) {
  const p = horizontalParts(ink), k = h / p.height;
  return { svg: `<g transform="translate(${x} ${y}) scale(${Number(k.toFixed(4))})">${p.body}</g>`, width: p.width * k };
}
const tess = (t: Theme, x: number, y: number, w: number, h: number, extra = {}) => tessellation(t, x, y, w, h, { contrastFn: contrast, ...extra });

export function linkedinPost(t: Theme) {
  let s = `<rect width="1080" height="1080" fill="${t.canvas}"/>`;
  s += field('kicker', text(90, 128, 'Note de méthode', { size: 26, fill: t.accent, w: 500 }));
  s += field('title', text(90, 222, 'Un chiffre ne dit', { size: 76, fill: t.text1, fam: SERIF, w: 500, ls: -1.5 }) + text(90, 306, 'jamais tout le joueur.', { size: 76, fill: t.text1, fam: SERIF, w: 500, ls: -1.5 }));
  s += field('body', text(90, 376, 'Tessera lit un joueur à travers ses percentiles, son rôle', { size: 26, fill: t.text2 }) + text(90, 412, 'tactique, ses profils similaires et son contexte, côte à côte.', { size: 26, fill: t.text2 }));
  s += field('figure', tess(t, 90, 470, 900, 400, { select: 'Passes progressives' }));
  s += field('source', text(90, 906, `Profil fictif. ${PROFILE.population}.`, { size: 18, fill: t.text3, fam: MONO }));
  s += logoAt(90, 966, 40, t.name === 'dark' ? 'onDark' : 'onLight').svg + text(990, 996, 'Evidence, assembled.', { size: 22, fill: t.text2, anchor: 'end' });
  return doc(1080, 1080, s, 'LinkedIn, publication 1 080 × 1 080');
}
export function banner(t: Theme, w: number, h: number, title: string) {
  let s = `<rect width="${w}" height="${h}" fill="${t.canvas}"/>`;
  const lh = h * 0.2, L = logoAt(w * 0.06, h / 2 - lh / 2, lh, 'onDark');
  s += L.svg + text(w * 0.06 + L.width + lh * 0.9, h / 2 + lh * 0.18, 'Football intelligence', { size: lh * 0.5, fill: t.text2 });
  s += field('figure', tess(t, w * 0.58, h * 0.14, w * 0.36, h * 0.72, { labels: false, legend: false }));
  return doc(w, h, s, title);
}
/** Aperçu de partage des pages publiques (Open Graph, X) : 1 200 × 630, profil fictif, aucune donnée réelle */
export function socialPreview(t: Theme) {
  let s = `<rect width="1200" height="630" fill="${t.canvas}"/>`;
  s += logoAt(72, 72, 44, 'onDark').svg;
  s += field('title', text(72, 300, 'Football', { size: 84, fill: t.text1, fam: SERIF, w: 500, ls: -1.5 }) + text(72, 390, 'intelligence', { size: 84, fill: t.text1, fam: SERIF, w: 500, ls: -1.5 }));
  s += field('signature', text(72, 462, 'Evidence, assembled.', { size: 32, fill: t.accent, w: 500 }));
  s += field('figure', tess(t, 640, 96, 488, 400, { labels: false, legend: false }));
  s += `<line x1="72" x2="1128" y1="540" y2="540" stroke="${t.subtle}"/>`;
  s += field('source', text(72, 578, 'Percentiles par rôle, comparaisons, liste de suivi, rapports de scouting', { size: 22, fill: t.text2 }) + text(1128, 578, 'Profil fictif', { size: 18, fill: t.text3, fam: MONO, anchor: 'end' }));
  return doc(1200, 630, s, 'Aperçu de partage 1 200 × 630');
}
export function reportCover(t: Theme) {
  let s = `<rect width="595" height="842" fill="${t.canvas}"/>` + logoAt(48, 44, 22, 'onLight').svg + field('confidentiality', text(547, 60, 'Confidentiel', { size: 10, fill: t.text3, anchor: 'end' }));
  s += `<line x1="48" x2="547" y1="90" y2="90" stroke="${t.strong}"/>`;
  s += field('kicker', text(48, 170, 'Rapport de scouting', { size: 13, fill: t.accent, w: 600 }));
  s += field('title', text(48, 222, PROFILE.player, { size: 44, fill: t.text1, fam: SERIF, w: 500, ls: -0.4 }));
  s += field('subtitle', text(48, 254, 'Milieu central, Ville-Marine FC', { size: 14, fill: t.text2 }) + text(48, 276, 'Saison 2025-26, établi le 3 décembre 2026', { size: 11.5, fill: t.text3 }));
  s += field('figure', tess(t, 48, 330, 499, 320));
  [['Rôle tactique', PROFILE.role], ['Minutes', '2 184'], ['Population', '184 joueurs']].forEach((k, i) => s += field('fact-' + (i + 1), text(48 + i * 170, 704, k[0], { size: 10, fill: t.text3 }) + text(48 + i * 170, 723, k[1], { size: 13, fill: t.text1, w: 600 })));
  s += `<line x1="48" x2="547" y1="788" y2="788" stroke="${t.subtle}"/>` + field('disclaimer', text(48, 808, 'Ce rapport éclaire une décision de recrutement ; il ne remplace pas une observation en direct.', { size: 9.5, fill: t.text3 }));
  return doc(595, 842, s, 'Couverture de rapport A4 (595 × 842 pt)');
}
const W = 1920, H = 1080;
export function deckCover(t: Theme) {
  let s = `<rect width="${W}" height="${H}" fill="${t.canvas}"/>`;
  s += field('kicker', text(120, 210, 'Revue de recrutement', { size: 30, fill: t.accent, w: 500 }));
  s += field('title', text(120, 360, 'Milieu central :', { size: 96, fill: t.text1, fam: SERIF, w: 500, ls: -2 }) + text(120, 470, 'liste resserrée', { size: 96, fill: t.text1, fam: SERIF, w: 500, ls: -2 }));
  s += field('subtitle', text(120, 570, 'Fenêtre estivale 2027', { size: 34, fill: t.text2 }) + text(120, 620, '12 profils retenus sur 184 comparés', { size: 34, fill: t.text2 }));
  s += field('figure', tess(t, 1080, 150, 720, 660, { legend: true }));
  s += `<line x1="120" x2="1800" y1="930" y2="930" stroke="${t.subtle}"/>` + logoAt(120, 966, 44, 'onDark').svg + field('confidentiality', text(1800, 1000, 'Confidentiel', { size: 22, fill: t.text3, anchor: 'end' }));
  return doc(W, H, s, 'Présentation, couverture 1 920 × 1 080');
}
export function deckSection(t: Theme) {
  let s = `<rect width="${W}" height="${H}" fill="${t.canvas}"/>` + field('number', text(120, 300, '02', { size: 40, fill: t.accent, fam: MONO }));
  s += field('title', text(120, 470, 'Comment nous lisons', { size: 110, fill: t.text1, fam: SERIF, w: 500, ls: -2.5 }) + text(120, 590, 'un profil', { size: 110, fill: t.text1, fam: SERIF, w: 500, ls: -2.5 }));
  s += `<g transform="translate(1500 380) scale(7)">${symbolGroup('onDark').replace(/#F0EDE6/g, t.raised).replace(/#C58A64/g, t.accent)}</g>`;
  s += logoAt(120, 980, 34, 'onDark').svg;
  return doc(W, H, s, 'Présentation, intercalaire');
}
export function deckContent(t: Theme) {
  let s = `<rect width="${W}" height="${H}" fill="${t.canvas}"/>`;
  s += field('title', text(120, 170, 'Marchetti se distingue par la progression,', { size: 56, fill: t.text1, fam: SERIF, w: 500, ls: -1 }) + text(120, 240, 'pas par la récupération', { size: 56, fill: t.text1, fam: SERIF, w: 500, ls: -1 }));
  s += field('figure', tess(t, 120, 320, 1000, 560, { select: 'Passes progressives' }));
  const rows = PROFILE.families.flatMap(F => F.metrics).slice(0, 7);
  s += field('table', rows.map((m, i) => text(1220, 360 + i * 74, m.name, { size: 24, fill: t.text2 }) + measuredBar(t, 1220, 384 + i * 74, 440, m.pct) + text(1800, 390 + i * 74, m.pct === null ? 'N/D' : `P${m.pct}`, { size: 28, fill: t.text1, w: 600, anchor: 'end', tnum: true })).join(''));
  s += field('source', text(120, 960, `Source : Tessera, ${PROFILE.population}. Profil fictif.`, { size: 22, fill: t.text3, fam: MONO }));
  s += logoAt(1650, 990, 26, 'onDark').svg;
  return doc(W, H, s, 'Présentation, page de constat');
}
export function deckClosing(t: Theme) {
  let s = `<rect width="${W}" height="${H}" fill="${t.canvas}"/>`;
  const L = logoAt(120, 380, 120, 'onDark'); s += L.svg;
  s += field('signature', text(120, 640, 'Evidence, assembled.', { size: 64, fill: t.text1, fam: SERIF, w: 500, ls: -1 }));
  s += field('contact', text(120, 760, 'prenom.nom@exemple.invalid', { size: 30, fill: t.text2, fam: MONO }));
  return doc(W, H, s, 'Présentation, page de clôture');
}
export function newsletterHeader(t: Theme) {
  let s = `<rect width="1200" height="300" fill="${t.canvas}"/>` + logoAt(64, 112, 52, 'onDark').svg;
  s += field('issue', text(1136, 132, 'Lettre de méthode', { size: 28, fill: t.text2, anchor: 'end' }) + text(1136, 178, 'Numéro 1, décembre 2026', { size: 22, fill: t.text3, anchor: 'end', fam: MONO }));
  s += `<line x1="64" x2="1136" y1="250" y2="250" stroke="${t.subtle}"/>`;
  return doc(1200, 300, s, 'En-tête de lettre 1 200 × 300 (affiché à 600 px)');
}

export function emailSignature(light: Theme) {
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><title>Signature e-mail Tessera</title></head>
<body style="margin:24px;background:#ffffff">
<!-- Modèle : remplacer les champs entre crochets. Tableau et styles en ligne pour les clients de messagerie.
     Le logo doit être servi en PNG depuis une adresse publique à définir (aucune n'est fixée en phase 5B). -->
<table role="presentation" cellpadding="0" cellspacing="0" style="font-family:${SANS};color:${light.text1};font-size:13px;line-height:18px">
 <tr><td style="padding:0 0 10px 0"><img src="../../assets/png/tessera-horizontal-on-light@2x.png" width="155" height="33" alt="Tessera" style="display:block;border:0"></td></tr>
 <tr><td style="font-weight:600;font-size:14px">[Prénom Nom]</td></tr>
 <tr><td style="color:${light.text2}">[Fonction]</td></tr>
 <tr><td style="padding-top:8px;color:${light.text2}">Tessera · Football intelligence</td></tr>
 <tr><td style="color:${light.accent}"><a href="mailto:prenom.nom@exemple.invalid" style="color:${light.accent};text-decoration:underline">prenom.nom@exemple.invalid</a></td></tr>
 <tr><td style="padding-top:10px;font-size:12px;line-height:16px;color:${light.text3}">Evidence, assembled.</td></tr>
</table>
</body></html>
`;
}

/**
 * E-mails transactionnels de Supabase Auth (confirmation d'adresse, nouveau mot de passe) : HTML sémantique à styles
 * en ligne, version texte, aucune image ni pixel de suivi, aucun lien autre que celui du message. Variable Supabase
 * par défaut ({{ .ConfirmationURL }}) : appliquer ces modèles ne change pas le parcours décrit dans
 * docs/authentication.md. Thème clair par défaut, thème sombre pour les clients qui suivent prefers-color-scheme.
 */
export interface TransactionalEmail { id: string; subject: string; preheader: string; title: string; body: string[]; cta: string; note: string }
export const TRANSACTIONAL_EMAILS: TransactionalEmail[] = [
  {
    id: 'auth-confirm-signup', subject: 'Confirmez votre adresse e-mail · Tessera',
    preheader: 'Un clic pour confirmer votre adresse e-mail.',
    title: 'Confirmez votre adresse e-mail',
    body: ['Vous avez créé un compte Tessera avec cette adresse. Confirmez-la pour continuer.', 'L\'accès aux données football est ouvert une fois le compte validé par l\'équipe.'],
    cta: 'Confirmer mon adresse',
    note: 'Ouvrez ce lien dans les minutes qui suivent sa réception. Si vous n\'avez pas créé de compte, ignorez ce message : rien ne sera activé.',
  },
  {
    id: 'auth-reset-password', subject: 'Choisissez un nouveau mot de passe · Tessera',
    preheader: 'Lien pour choisir un nouveau mot de passe.',
    title: 'Choisissez un nouveau mot de passe',
    body: ['Une demande de nouveau mot de passe a été faite pour le compte Tessera lié à cette adresse.'],
    cta: 'Choisir un nouveau mot de passe',
    note: 'Ouvrez ce lien dans les minutes qui suivent sa réception ; passé ce délai, refaites la demande. Si vous n\'êtes pas à l\'origine de la demande, ignorez ce message : votre mot de passe ne change pas.',
  },
];
const URL_VAR = '{{ .ConfirmationURL }}';
export function transactionalEmailHtml(m: TransactionalEmail, light: Theme, dark: Theme) {
  const p = (t: string) => `<p style="margin:0 0 16px 0">${esc(t)}</p>`;
  return `<!doctype html>
<html lang="fr" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>${esc(m.subject)}</title>
<!-- Modèle Supabase Auth généré depuis les jetons Tessera (brand/scripts/templates.ts). Aucune image, aucun pixel de suivi. -->
<style>
@media (prefers-color-scheme: dark) {
  .ts-body, .ts-outer { background:${dark.canvas} !important; }
  .ts-card { background:${dark.surface} !important; border-color:${dark.subtle} !important; }
  .ts-text1 { color:${dark.text1} !important; }
  .ts-text2 { color:${dark.text2} !important; }
  .ts-text3 { color:${dark.text3} !important; }
  .ts-cta { background:${dark.accent} !important; color:${dark.onAccent} !important; }
  .ts-link { color:${dark.text1} !important; }
}
</style>
</head>
<body class="ts-body" style="margin:0;padding:0;background:${light.canvas}">
<div style="display:none;max-height:0;overflow:hidden">${esc(m.preheader)}</div>
<table role="presentation" class="ts-outer" width="100%" cellpadding="0" cellspacing="0" style="background:${light.canvas}">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" class="ts-card" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${light.surface};border:1px solid ${light.subtle};border-radius:8px">
<tr><td style="padding:32px 32px 8px 32px;font-family:${SERIF};font-size:22px;line-height:28px;color:${light.text1}" class="ts-text1">Tessera</td></tr>
<tr><td style="padding:16px 32px 0 32px;font-family:${SANS};font-size:16px;line-height:24px;color:${light.text2}" class="ts-text2">
<h1 class="ts-text1" style="margin:0 0 16px 0;font-family:${SANS};font-size:22px;line-height:30px;font-weight:600;color:${light.text1}">${esc(m.title)}</h1>
${m.body.map(p).join('\n')}
</td></tr>
<tr><td style="padding:8px 32px 24px 32px">
<a class="ts-cta" href="${URL_VAR}" style="display:inline-block;padding:14px 22px;border-radius:4px;background:${light.accent};color:${light.onAccent};font-family:${SANS};font-size:16px;line-height:20px;font-weight:600;text-decoration:none">${esc(m.cta)}</a>
</td></tr>
<tr><td style="padding:0 32px 24px 32px;font-family:${SANS};font-size:14px;line-height:21px;color:${light.text3}" class="ts-text3">
<p style="margin:0 0 12px 0">Le bouton ne fonctionne pas ? Copiez cette adresse dans votre navigateur :</p>
<p style="margin:0 0 16px 0;word-break:break-all"><a class="ts-link" href="${URL_VAR}" style="color:${light.text1};text-decoration:underline">${URL_VAR}</a></p>
<p style="margin:0">${esc(m.note)}</p>
</td></tr>
<tr><td style="padding:16px 32px 32px 32px;border-top:1px solid ${light.subtle};font-family:${SANS};font-size:13px;line-height:19px;color:${light.text3}" class="ts-text3">
Message automatique lié à votre compte Tessera ; il ne contient aucune publicité. Tessera · Football intelligence · Evidence, assembled.
</td></tr>
</table>
</td></tr>
</table>
</body></html>
`;
}
export function transactionalEmailText(m: TransactionalEmail) {
  return [`${m.title}`, '', ...m.body.flatMap(t => [t, '']), `${m.cta} :`, URL_VAR, '', m.note, '', '--', 'Message automatique lié à votre compte Tessera ; il ne contient aucune publicité.', 'Tessera · Football intelligence · Evidence, assembled.', ''].join('\n');
}

export function landingSections(dark: Theme) {
  const logo = horizontalParts('onDark');
  const fig = (w: number, h: number, body: string) => `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Profil fictif en tessellation" style="width:100%;height:auto;display:block">${body}</svg>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tessera landing sections (template)</title>
<link rel="stylesheet" href="../../tokens/build/tessera.css">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono&family=IBM+Plex+Sans:wght@400;500;600&family=Newsreader:opsz,wght@6..72,500&display=swap" rel="stylesheet">
<style>
/* Template only: not deployed. Uses the generated token variables; production will self-host the fonts. */
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--ts-color-bg-canvas);color:var(--ts-color-text-primary);font:var(--ts-type-body-l);overflow-x:clip}
.in{max-width:var(--ts-layout-content-max);margin:auto;padding-inline:max(5vw,var(--ts-layout-margin-min))}
header .in{display:flex;align-items:center;justify-content:space-between;gap:24px;padding-block:24px}
nav{display:flex;gap:28px;flex-wrap:wrap}
a{color:var(--ts-color-text-primary)}
nav a{color:var(--ts-color-text-secondary);text-decoration:none}
nav a:hover{color:var(--ts-color-text-primary)}
a:focus-visible,.btn:focus-visible{outline:var(--ts-border-focus) solid var(--ts-color-focus-ring);outline-offset:var(--ts-border-focus-offset)}
h1,h2{font:var(--ts-type-display-xl);letter-spacing:var(--ts-type-display-xl-tracking);margin:0 0 20px}
h2{font:var(--ts-type-display-l);letter-spacing:var(--ts-type-display-l-tracking)}
h3{font:var(--ts-type-title-section);margin:0 0 8px}
p{margin:0 0 16px;color:var(--ts-color-text-secondary);max-width:60ch}
.hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:56px;align-items:center;padding-block:64px 96px}
.btn{display:inline-flex;align-items:center;min-height:48px;padding:0 22px;border-radius:var(--ts-radius-sm);font:var(--ts-type-heading-s);text-decoration:none}
.btn.p{background:var(--ts-color-accent);color:var(--ts-color-on-accent)}
.btn.p:hover{background:var(--ts-color-accent-hover)}
.btn.s{color:var(--ts-color-text-primary);border:1px solid var(--ts-color-border-control)}
.cta{display:flex;gap:16px;flex-wrap:wrap;margin-top:28px}
section{border-top:1px solid var(--ts-color-border-subtle);padding-block:72px}
.three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:32px;margin-top:32px}
.note{font:var(--ts-type-footnote);font-family:var(--ts-font-mono);color:var(--ts-color-text-tertiary)}
footer{border-top:1px solid var(--ts-color-border-subtle);padding-block:40px;font:var(--ts-type-body-s);color:var(--ts-color-text-tertiary)}
footer .in{display:flex;justify-content:space-between;gap:24px;flex-wrap:wrap}
@media (max-width:767px){.hero,.three{grid-template-columns:minmax(0,1fr)}h1{font:var(--ts-type-display-l)}}
</style></head>
<body class="ts-theme-dark">
<header><div class="in"><a href="#" aria-label="Tessera, home"><svg viewBox="0 0 ${logo.width.toFixed(2)} ${logo.height}" style="height:30px;width:auto;display:block" aria-hidden="true">${logo.body}</svg></a>
<nav aria-label="Main"><a href="#product">Product</a><a href="#method">Methodology</a><a href="#access">Access</a></nav></div></header>
<main>
<div class="in hero"><div><h1>Football intelligence, assembled.</h1>
<p>Percentiles, tactical roles, similar profiles and scouting reports, side by side. Every number states its population and its period.</p>
<div class="cta"><a class="btn p" href="#access">Request access</a><a class="btn s" href="#method">Read the methodology</a></div></div>
<figure style="margin:0">${fig(620, 420, tessellation(dark, 0, 10, 620, 400, { contrastFn: contrast, select: 'Passes progressives' }))}<figcaption class="note" style="margin-top:10px">Fictional profile. Tiles: action families sized by role weight, toned by percentile.</figcaption></figure></div>
<section id="product"><div class="in"><h2>Several views of one player</h2>
<div class="three">
<div><h3>Percentiles</h3><p>Each action compared with players of the same role, league and season.</p></div>
<div><h3>Tactical role</h3><p>A role read from the actions themselves, not from the position on the team sheet.</p></div>
<div><h3>Similar profiles</h3><p>Players whose combination of actions resembles this one, within the same role.</p></div>
</div></div></section>
<section id="method"><div class="in"><h2>Numbers with their context</h2>
<p>A percentile without a population is a rumour. Tessera prints the comparison group and the period next to every value, and shows missing data as missing.</p>
<p class="note">Example: P91, passes progressives par 90, 184 milieux centraux, Division A, 2025-26.</p></div></section>
<section id="access"><div class="in"><h2>Access</h2><p>Tessera is open to a limited number of clubs and analysts.</p><div class="cta"><a class="btn p" href="mailto:contact@exemple.invalid">Request access</a></div></div></section>
</main>
<footer><div class="in"><span>Tessera · Football intelligence</span><span>Evidence, assembled.</span></div></footer>
</body></html>
`;
}
