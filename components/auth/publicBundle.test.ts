/**
 * Paquet public des pages de connexion et de compte (login.html), servi avant toute connexion : il ne contient ni
 * page de l'application, ni donnée, ni bibliothèque lourde. À l'inverse, la bibliothèque de formulaires de ces
 * pages n'entre pas dans l'application.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';

const IMPORT = /(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

function resolve(from: string, spec: string): string | null {
  const base = normalize(join(dirname(from), spec));
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.tsx'), join(base, 'index.ts')]) {
    if (existsSync(candidate) && /\.(tsx?|js)$/.test(candidate)) return candidate.split('\\').join('/');
  }
  return null;
}

/** Modules du dépôt et paquets atteints depuis une entrée, imports différés compris */
function graph(entry: string): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>(), packages = new Set<string>(), queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    // Les imports de types disparaissent du build : ils ne comptent pas
    const source = readFileSync(file, 'utf8').replace(/^import type [^;]+;$/gm, '');
    for (const match of source.matchAll(IMPORT)) {
      const spec = match[1] ?? match[2];
      if (/\.(css|svg|woff2?)$/.test(spec)) continue;
      if (spec.startsWith('.')) { const target = resolve(file, spec); if (target) queue.push(target); } else packages.add(spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);
    }
  }
  return { files, packages };
}

describe('paquet public de connexion', () => {
  const login = graph('login.tsx');

  it('paquets : React, les icônes et la bibliothèque de formulaires, rien d\'autre', () => {
    expect([...login.packages].sort()).toEqual(['lucide-react', 'react', 'react-dom', 'react-hook-form']);
  });

  it('modules : connexion, compte, primitives de formulaire, marque et thème ; aucune page ni donnée de l\'application', () => {
    const allowed = [/^login\.tsx$/, /^components\/auth\//, /^components\/ui\/(Button|Field|Notice|Meter)\.tsx$/, /^components\/brand\//, /^hooks\/useTheme\.ts$/, /^theme\//,
      /^services\/(authService|entitlements|userStorage)\.ts$/];
    const outside = [...login.files].filter(file => !allowed.some(rule => rule.test(file)));
    expect(outside).toEqual([]);
    // Le module qui regroupe les primitives de l'application (graphiques, tableaux) n'est jamais importé ici
    expect(login.files.has('components/ui/index.tsx')).toBe(false);
  });

  it('la bibliothèque de formulaires reste dans ce paquet : l\'application ne l\'importe pas', () => {
    const app = graph('index.tsx');
    expect(app.files.size).toBeGreaterThan(100);
    expect(app.packages.has('react-hook-form')).toBe(false);
    expect([...app.files].filter(file => /^components\/auth\/(account\/|LoginPage)/.test(file))).toEqual([]);
  });
});
