/**
 * Nom du produit dans l'interface : Tessera. L'ancien nom ne subsiste que dans des contrats techniques (clés de
 * stockage, identifiants de modèle, format d'export, faits envoyés à l'IA), jamais dans un texte affiché.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOTS = ['components', 'services', 'hooks', 'utils', 'theme', 'App.tsx', 'index.tsx', 'login.tsx', 'index.html', 'login.html'];

/** Lignes où l'ancien nom reste, écrit en toutes lettres, pour une raison technique : `fichier` puis extrait attendu */
const KEPT: [string, string][] = [
  // Format du fichier d'export des dossiers : un fichier déjà exporté doit rester importable
  ['services/scoutReportStore.ts', "app: 'ScoutVision'"],
  // Fait envoyé à l'IA (en anglais, jamais affiché) : son libellé change avec le prompt, sous une nouvelle version
  ['components/PlayerInsights.tsx', "lines.push('ScoutVision statistical projection"],
];

function sources(path: string, out: string[] = []): string[] {
  if (statSync(path).isDirectory()) { for (const name of readdirSync(path)) sources(join(path, name), out); return out; }
  if (/\.(tsx?|html)$/.test(path) && !/\.test\.|\.generated\./.test(path)) out.push(path);
  return out;
}

/** Commentaires retirés (bloc, fin de ligne, HTML) : seul le code et ses textes restent */
const code = (source: string) => source
  .replace(/\/\*[\s\S]*?\*\//g, block => block.replace(/[^\n]/g, ' '))
  .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1')
  .replace(/<!--[\s\S]*?-->/g, block => block.replace(/[^\n]/g, ' '));

describe('nom du produit dans l\'interface', () => {
  it('aucun texte affiché ne porte l\'ancien nom ; seuls les contrats techniques listés le gardent', () => {
    const found: string[] = [];
    for (const file of ROOTS.flatMap(root => sources(root))) {
      code(readFileSync(file, 'utf8')).split('\n').forEach((line, index) => {
        // Écrit comme un nom (« ScoutVision », « SCOUTVISION ») ; les identifiants (scoutvision_…, …ScoutVision, SCOUTVISION_…) ne sont pas des textes
        if (!/\bScoutVision\b|\bSCOUTVISION\b/.test(line)) return;
        const path = file.split('\\').join('/');
        if (KEPT.some(([keptFile, excerpt]) => keptFile === path && line.includes(excerpt))) return;
        found.push(`${path}:${index + 1}: ${line.trim().slice(0, 120)}`);
      });
    }
    expect(found).toEqual([]);
  });

  it('chaque exception listée existe encore (la liste ne garde pas d\'entrée morte)', () => {
    for (const [file, excerpt] of KEPT) expect(code(readFileSync(file, 'utf8')), `${file} : ${excerpt}`).toContain(excerpt);
  });

  it('pages d\'entrée : titre Tessera', () => {
    expect(readFileSync('index.html', 'utf8')).toContain('<title>Tessera</title>');
    expect(readFileSync('login.html', 'utf8')).toContain('<title>Connexion · Tessera</title>');
  });
});
