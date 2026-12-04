#!/usr/bin/env node
/**
 * Tessera - sert le build de production pour les contrôles des pages publiques (CI, poste local), avec des
 * identifiants jetables générés en mémoire : mot de passe aléatoire jamais affiché ni écrit, secret de session
 * aléatoire. Aucune donnée (`/data` répond 503), aucune base, aucun service tiers.
 *
 *   npm run build && TESSERA_SITE_INDEXING=on PORT=10000 node scripts/serve_public_build.mjs
 *
 * Ne sert jamais en production : Heroku démarre `npm start` avec ses propres variables.
 */
import { randomBytes, scryptSync } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

if (!existsSync('dist-server/production.js') || !existsSync('dist/site.html')) {
  console.error('Build absent : lancez npm run build.');
  process.exit(2);
}
const b64u = buf => buf.toString('base64url');
const N = 2 ** 14, r = 8, p = 1;
const salt = randomBytes(16);
const hash = scryptSync(randomBytes(32).toString('base64url').normalize('NFKC'), salt, 32, { N, r, p, maxmem: 64 * 1024 * 1024 });
const env = {
  ...process.env,
  NODE_ENV: 'production',
  PORT: process.env.PORT || '10000',
  SCOUTVISION_AUTH_USER: 'controle-jetable',
  SCOUTVISION_AUTH_PASSWORD_HASH: ['scrypt', N, r, p, b64u(salt), b64u(hash)].join(':'),
  SCOUTVISION_SESSION_SECRET: b64u(randomBytes(32)),
  // Dossier de données vide et temporaire : les pages publiques n'en lisent rien
  SCOUTVISION_DATA_DIR: mkdtempSync(path.join(tmpdir(), 'tessera-sans-donnees-')),
  PITCHAPI_DATA_TOKEN: '',
};
const child = spawn(process.execPath, ['dist-server/production.js'], { env, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', code => process.exit(code ?? 0));
