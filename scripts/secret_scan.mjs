#!/usr/bin/env node
/**
 * Tessera - recherche de secrets dans le dépôt (phase 5E), sans dépendance
 *
 *   node scripts/secret_scan.mjs              fichiers suivis par Git (arbre courant)
 *   node scripts/secret_scan.mjs --history    en plus, chaque ligne ajoutée dans l'historique (git log -p)
 *
 * Motifs à forte confiance seulement (forme exacte des clés réelles : Stripe live, secret de webhook, clés Supabase
 * secrètes, Anthropic, Google, GitHub, Slack, AWS, clés privées PEM, URL de base avec mot de passe). Les valeurs
 * fictives des tests sont reconnues par leur forme (« fictif », « exemple », « test », caractères répétés) et
 * ignorées. Code de sortie 1 au premier secret probable ; la valeur trouvée n'est jamais affichée, seulement
 * le fichier, la ligne (ou le commit) et le type.
 *
 * Complète la détection de secrets de GitHub (dépôt public) : celle-ci reste la référence pour l'historique distant.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const RULES = [
  ['Stripe live secret or restricted key', /\b[sr]k_live_[A-Za-z0-9]{20,}/],
  ['Stripe webhook secret', /\bwhsec_[A-Za-z0-9]{24,}/],
  ['Supabase secret key', /\bsb_secret_[A-Za-z0-9_-]{20,}/],
  ['Anthropic API key', /\bsk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{40,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ['Slack token', /\bxox[abposr]-[A-Za-z0-9-]{20,}/],
  ['AWS access key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['Private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/],
  ['Database URL with password', /\bpostgres(?:ql)?:\/\/[^:\s/'"]+:[^@\s'"]{8,}@[A-Za-z0-9.-]+\.(?:supabase\.co|supabase\.com|amazonaws\.com|herokuapp\.com|neon\.tech)/],
];

/** Valeur manifestement fictive (tests, exemples, documentation) */
const FAKE = /fictiv|fictif|exemple|example|dummy|placeholder|jetable|xxxx|0000000|1234567|abcdef|test_?cle|cle_?test|<[^>]+>|\$\{|\.\.\./i;
const SKIP_FILE = /(^|\/)(package-lock\.json|.*\.(png|jpe?g|webp|gif|ico|woff2?|ttf|otf|pdf|parquet|zip|gz))$/i;

function scanLine(line) {
  for (const [name, re] of RULES) {
    const m = re.exec(line);
    if (m && !FAKE.test(m[0]) && !FAKE.test(line.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40))) return name;
  }
  return null;
}

const findings = [];
const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
for (const file of files) {
  if (SKIP_FILE.test(file)) continue;
  let text;
  try { if (statSync(file).size > 5 * 1024 * 1024) continue; text = readFileSync(file, 'utf8'); } catch { continue; }
  text.split('\n').forEach((line, i) => { const hit = scanLine(line); if (hit) findings.push(`${file}:${i + 1} ${hit}`); });
}

if (process.argv.includes('--history')) {
  const log = execFileSync('git', ['log', '--all', '-p', '--no-color', '--unified=0', '--format=commit %H'], { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });
  let commit = '?';
  let file = '?';
  for (const line of log.split('\n')) {
    if (line.startsWith('commit ')) { commit = line.slice(7, 19); continue; }
    if (line.startsWith('+++ ')) { file = line.slice(6); continue; }
    if (!line.startsWith('+') || SKIP_FILE.test(file)) continue;
    const hit = scanLine(line.slice(1));
    if (hit) findings.push(`historique ${commit} ${file} ${hit}`);
  }
}

if (findings.length) {
  console.log(`Secrets probables (${findings.length}) — valeurs non affichées :`);
  [...new Set(findings)].forEach(f => console.log(`  ${f}`));
  console.log('\nRévoquer la clé chez le fournisseur avant toute réécriture d\'historique.');
  process.exit(1);
}
console.log(`Aucun secret probable (${files.length} fichiers suivis${process.argv.includes('--history') ? ', historique complet' : ''}).`);
