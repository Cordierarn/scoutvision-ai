/**
 * Génère tous les fichiers dérivés de brand/ depuis les jetons et la géométrie du logo.
 *   npm run brand:build            écrit les fichiers
 *   npm run brand:build -- --check échoue si un fichier généré n'est pas à jour
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { generate, staleFiles } from './generate';
import { BRAND_DIR } from './tokens';

const files = generate();
const stale = staleFiles(files);
if (process.argv.includes('--check')) {
  if (stale.length) { console.error(`brand : ${stale.length} fichier(s) à régénérer (npm run brand:build) :\n  ${stale.join('\n  ')}`); process.exit(1); }
  console.log(`brand : ${files.size} fichiers générés, tous à jour.`);
} else {
  for (const rel of stale) { const abs = join(BRAND_DIR, rel); mkdirSync(dirname(abs), { recursive: true }); writeFileSync(abs, files.get(rel)!); }
  console.log(`brand : ${files.size} fichiers générés, ${stale.length} écrit(s).`);
}
