/**
 * Tessera - contrôle de préparation au lancement (lecture seule)
 *
 *   npm run check:launch               registre + identité légale de l'environnement courant
 *   npm run check:launch -- --json     même rapport en JSON
 *   node dist-server/launch.js         même contrôle sur l'instance (heroku run), après le build
 *
 * Point d'entrée : server/launch/main.ts (ce module n'exécute rien à l'import).
 *
 * Code de sortie : 0 seulement si le lancement est possible (toutes les portes levées, identité légale complète,
 * GO du propriétaire) ; 1 sinon ; 2 si le registre est illisible. Rien n'est modifié, rien n'est envoyé.
 * Les valeurs des variables ne sont jamais affichées, seulement leur absence.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { GATE_CATEGORIES, assessReadiness, type GateManifest } from './gates';

export const MANIFEST_PATH = 'docs/launch/launch-gates.json';

export function runLaunchCheck(options: { root: string; env: Record<string, string | undefined>; json: boolean; print: (line: string) => void }): number {
  let manifest: GateManifest;
  try {
    manifest = JSON.parse(readFileSync(path.join(options.root, MANIFEST_PATH), 'utf8')) as GateManifest;
  } catch {
    options.print(`Registre illisible : ${MANIFEST_PATH}`);
    return 2;
  }
  const r = assessReadiness(manifest, options.env, p => existsSync(path.join(options.root, p)));
  if (options.json) {
    options.print(JSON.stringify({ verdict: r.verdict, launchable: r.launchable, counts: r.counts, blockingTechnical: r.blockingTechnical, open: r.open.map(g => ({ id: g.id, category: g.category, state: g.state, owner: g.owner })), legalProblems: r.legalProblems, manifestErrors: r.manifestErrors }, null, 2));
    return r.launchable ? 0 : 1;
  }
  options.print(`Portes de lancement (registre du ${manifest.updated}) : ${Object.entries(r.counts).map(([s, n]) => `${s} ${n}`).join(', ')}`);
  for (const category of GATE_CATEGORIES) {
    const gates = manifest.gates.filter(g => g.category === category);
    if (gates.length === 0) continue;
    options.print(`\n${category}`);
    for (const g of gates) options.print(`  ${g.state.padEnd(14)} ${g.id.padEnd(30)} ${g.title}`);
  }
  if (r.manifestErrors.length) {
    options.print('\nRegistre incohérent :');
    r.manifestErrors.forEach(e => options.print(`  - ${e}`));
  }
  options.print(r.legalProblems.length ? '\nIdentité légale incomplète (variables du serveur) :' : '\nIdentité légale : tous les éléments sont renseignés (leur justesse reste à valider).');
  r.legalProblems.forEach(p => options.print(`  - ${p}`));
  options.print(`\nGO du propriétaire : ${manifest.launchApproval ? 'enregistré' : 'absent'}`);
  options.print(`Verdict : ${r.verdict}${r.launchable ? '' : ' — lancement impossible en l\'état'}`);
  return r.launchable ? 0 : 1;
}
