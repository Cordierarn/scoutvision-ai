/** Lecture du fichier canonique de jetons (DTCG) et résolution des alias. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const BRAND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const TOKENS_FILE = join(BRAND_DIR, 'tokens', 'tessera.tokens.json');

export interface Token { $type?: string; $value: unknown; $description?: string; $extensions?: Record<string, unknown> }
export type Tree = { [k: string]: Tree | Token | string };

export const isToken = (v: unknown): v is Token => typeof v === 'object' && v !== null && '$value' in v;

export function loadTokens(): Tree {
  return JSON.parse(readFileSync(TOKENS_FILE, 'utf8')) as Tree;
}

/** Aplatit l'arbre : chemin pointé -> jeton, en héritant de $type depuis les groupes. */
export function flatten(tree: Tree, prefix = '', inherited?: string, out = new Map<string, Token>()): Map<string, Token> {
  const groupType = typeof tree.$type === 'string' ? (tree.$type as string) : inherited;
  for (const [k, v] of Object.entries(tree)) {
    if (k.startsWith('$')) continue;
    const path = prefix ? `${prefix}.${k}` : k;
    if (isToken(v)) out.set(path, { ...v, $type: v.$type ?? groupType });
    else if (typeof v === 'object') flatten(v as Tree, path, groupType, out);
  }
  return out;
}

export const ALIAS = /^\{([^}]+)\}$/;

export class Tokens {
  readonly flat: Map<string, Token>;
  constructor(readonly tree: Tree = loadTokens()) { this.flat = flatten(tree); }
  /** Valeur résolue (suit les alias, y compris dans les objets composites). */
  value(path: string, seen: string[] = []): unknown {
    const t = this.flat.get(path);
    if (!t) throw new Error(`Jeton inconnu : ${path}`);
    if (seen.includes(path)) throw new Error(`Alias circulaire : ${[...seen, path].join(' -> ')}`);
    return this.resolve(t.$value, [...seen, path]);
  }
  resolve(v: unknown, seen: string[] = []): unknown {
    if (typeof v === 'string') { const m = ALIAS.exec(v); return m ? this.value(m[1], seen) : v; }
    if (Array.isArray(v)) return v.map(x => this.resolve(x, seen));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, this.resolve(x, seen)]));
    return v;
  }
  type(path: string): string | undefined { return this.flat.get(path)?.$type; }
  /** Couleur résolue en #RRGGBB. */
  hex(path: string): string {
    const v = this.value(path) as { hex?: string };
    if (!v || typeof v.hex !== 'string') throw new Error(`${path} n'est pas une couleur`);
    return v.hex;
  }
  px(path: string): number {
    const v = this.value(path) as { value: number; unit: string };
    return v.value;
  }
  paths(prefix: string): string[] { return [...this.flat.keys()].filter(p => p === prefix || p.startsWith(prefix + '.')); }
}
