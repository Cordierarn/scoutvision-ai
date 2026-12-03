import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastChecks, copperChecks, cvdChecks } from './scripts/audit';
import { generate, staleFiles } from './scripts/generate';
import { PIXEL, WORDMARK, master } from './scripts/logo';
import { ALIAS, BRAND_DIR, Tokens, isToken, loadTokens } from './scripts/tokens';
import { PROFILE, allocate, tessellation, theme } from './scripts/viz';
import { contrast } from './scripts/color';

const tk = new Tokens();
const read = (rel: string) => readFileSync(join(BRAND_DIR, rel), 'utf8');
const files = generate(tk);

describe('jetons DTCG', () => {
  it('chaque jeton a un type DTCG connu et chaque alias se résout', () => {
    const types = new Set(['color', 'dimension', 'fontFamily', 'fontWeight', 'duration', 'cubicBezier', 'number', 'typography', 'shadow']);
    for (const [path, t] of tk.flat) {
      expect(types.has(t.$type ?? ''), `${path} : $type ${t.$type}`).toBe(true);
      expect(() => tk.value(path), path).not.toThrow();
    }
  });
  it('les couleurs littérales ont un hex cohérent avec leurs composantes et aucune chaîne parasite', () => {
    for (const [path, t] of tk.flat) {
      if (t.$type !== 'color' || typeof t.$value === 'string') continue;
      const v = t.$value as { colorSpace: string; components: number[]; hex: string; alpha?: unknown };
      expect(v.colorSpace, path).toBe('srgb');
      expect(v.hex, path).toMatch(/^#[0-9A-F]{6}$/);
      v.components.forEach((c, i) => expect(Math.round(c * 255), path).toBe(parseInt(v.hex.slice(1 + i * 2, 3 + i * 2), 16)));
      if (v.alpha !== undefined) expect(typeof v.alpha, path).toBe('number');
    }
  });
  it('les cinq couleurs de base sont celles validées', () => {
    expect(['obsidian', 'graphite', 'ivory', 'mineral-copper', 'burnished-copper'].map(k => tk.hex(`color.core.${k}`)))
      .toEqual(['#121416', '#25292C', '#F0EDE6', '#C58A64', '#9A5730']);
  });
  it('les alias sont des références et non des valeurs recopiées', () => {
    const raw = JSON.stringify(loadTokens());
    expect(raw).toContain('"{color.core.obsidian}"');
    for (const [, t] of tk.flat) if (typeof t.$value === 'string' && t.$value.startsWith('{')) expect(t.$value).toMatch(ALIAS);
    expect(isToken(loadTokens())).toBe(false);
  });
});

describe('accessibilité mesurée', () => {
  it('toutes les paires de contraste atteignent le seuil WCAG AA', () => {
    const fails = contrastChecks(tk).filter(c => !c.pass).map(c => `${c.theme} ${c.fg} / ${c.bg} : ${c.ratio.toFixed(2)}`);
    expect(fails).toEqual([]);
  });
  it('les paliers voisins de percentile restent distincts en vision simulée', () => {
    expect(cvdChecks(tk).filter(c => !c.pass)).toEqual([]);
  });
  it('le cuivre reste éloigné de toutes les couleurs de données', () => {
    expect(copperChecks(tk).filter(c => !c.pass)).toEqual([]);
  });
});

describe('fichiers générés', () => {
  it('sont à jour (npm run brand:build)', () => {
    expect(staleFiles(files)).toEqual([]);
  });
  it('le CSS expose des triplets RGB entiers 0-255 et les trois thèmes', () => {
    const css = read('tokens/build/tessera.css');
    for (const t of ['dark', 'light', 'paper']) expect(css).toContain(`.ts-theme-${t}`);
    const triplets = [...css.matchAll(/-rgb: ([^;]+);/g)].map(m => m[1]);
    expect(triplets.length).toBeGreaterThan(50);
    for (const t of triplets) expect(t).toMatch(/^(\d{1,3}) (\d{1,3}) (\d{1,3})$/);
    expect(css).toContain('prefers-reduced-motion');
  });
  it('le front matter de DESIGN.md porte une couleur primaire et des références résolues', () => {
    const md = read('DESIGN.md'), fm = md.split('\n---\n')[0];
    expect(fm).toContain('primary: "#C58A64"');
    const colors = new Set([...fm.matchAll(/^ {4}([a-z0-9-]+): "#/gm)].map(m => m[1]));
    for (const [, ref] of fm.matchAll(/"\{colors\.(?:dark|light|paper)\.([a-z0-9-]+)\}"/g)) expect(colors.has(ref), ref).toBe(true);
    for (const h of ['## Overview', '## Colors', '## Typography', '## Layout', '## Elevation', '## Shapes', '## Motion', '## Voice', '## Components', "## Do's and Don'ts"]) expect(md).toContain(h);
  });
});

describe('logo', () => {
  const logos = readdirSync(join(BRAND_DIR, 'assets/logo')).filter(f => f.endsWith('.svg'));
  it('seize masters, sans texte, script ni ressource externe', () => {
    expect(logos).toHaveLength(16);
    for (const f of logos) {
      const s = read(`assets/logo/${f}`);
      expect(s, f).toMatch(/viewBox="0 0 [\d.]+ [\d.]+"/);
      expect(s, f).not.toMatch(/<text|<script|<image|href=|url\(|on[a-z]+=/i);
    }
  });
  it('chaque encre n’utilise que ses couleurs', () => {
    const allowed: Record<string, string[]> = { 'on-dark': ['#F0EDE6', '#C58A64'], 'on-light': ['#121416', '#9A5730'], black: ['#000000'], white: ['#FFFFFF'] };
    for (const f of logos) {
      const ink = Object.keys(allowed).find(k => f.endsWith(`-${k}.svg`))!;
      const fills = [...read(`assets/logo/${f}`).matchAll(/fill="(#[0-9A-Fa-f]{3,6})"/g)].map(m => m[1].toUpperCase().replace(/^#(\w)(\w)(\w)$/, '#$1$1$2$2$3$3'));
      expect(fills.length, f).toBeGreaterThan(0);
      for (const c of fills) expect(allowed[ink], `${f} : ${c}`).toContain(c);
    }
  });
  it('le joint et l’incrustation restent dans le champ du T et les coupes pixel tombent sur la grille', () => {
    for (const pol of ['positive', 'reverse'] as const) {
      const m = master(pol);
      expect(m.inlay.x + m.inlay.w / 2).toBeCloseTo(24, 6);
      expect(m.inlay.y).toBeGreaterThanOrEqual(6);
    }
    for (const [size, m] of Object.entries(PIXEL)) {
      for (const n of m.halves.join(' ').match(/-?\d+(\.\d+)?/g)!) expect(Number.isInteger(Number(n)), `${size} : ${n}`).toBe(true);
      expect(Number.isInteger(m.inlay.x) && Number.isInteger(m.inlay.w)).toBe(true);
    }
  });
  it('le mot-symbole provient d’Archivo 2.001 vectorisé', () => {
    expect(WORDMARK.font.version).toMatch(/2\.001/);
    expect(WORDMARK.path).toMatch(/^M[\d\s.HLMQVZ-]+$/);
  });
});

describe('visualisation de profil', () => {
  it('la répartition garde le total et au moins une unité par élément', () => {
    for (const [w, total] of [[[3, 2], 12], [[2, 1, 1], 12], [[1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 9], 12], [[5, 4, 4, 3], 8]] as [number[], number][]) {
      const a = allocate(w, total);
      expect(a.reduce((x, y) => x + y, 0)).toBe(total);
      expect(Math.min(...a)).toBeGreaterThanOrEqual(1);
    }
    expect(() => allocate(new Array(13).fill(1), 12)).toThrow();
  });
  it('une valeur absente devient N/D en contour pointillé, et le cuivre n’est qu’un contour', () => {
    const t = theme(tk, 'dark'), svg = tessellation(t, 0, 0, 600, 400, { contrastFn: contrast, select: 'Passes progressives' });
    const missing = PROFILE.families.flatMap(F => F.metrics).filter(m => m.pct === null).length;
    expect(missing).toBeGreaterThan(0);
    expect(svg.match(/stroke-dasharray="4 3"/g)!.length).toBe(missing);
    expect(svg).toContain('>N/D<');
    expect(svg).not.toContain(`fill="${t.selected}"`);
    expect(svg.match(new RegExp(`stroke="${t.selected}"`, 'g'))!.length).toBe(1);
  });
});

describe('modèles et exports', () => {
  it('les modèles SVG n’embarquent ni script ni ressource distante', () => {
    for (const [rel, c] of files) if (rel.startsWith('templates/') && rel.endsWith('.svg')) expect(c, rel).not.toMatch(/<script|href="http|on[a-z]+=/i);
  });
  it('les PNG attendus existent avec la bonne taille', () => {
    const { jobs } = JSON.parse(read('scripts/png-jobs.json')) as { jobs: [string, string, number | string, number | null, boolean][] };
    for (const [, out, w, h] of jobs) {
      const p = join(BRAND_DIR, 'assets/png', out);
      expect(existsSync(p), out).toBe(true);
      const b = readFileSync(p);
      expect(b.subarray(1, 4).toString(), out).toBe('PNG');
      if (typeof w === 'number') expect(b.readUInt32BE(16), out).toBe(w);
      if (typeof h === 'number') expect(b.readUInt32BE(20), out).toBe(h);
      if (typeof w === 'string') expect(b.readUInt32BE(20), out).toBe(Number(w.slice(1)));
    }
  });
});
