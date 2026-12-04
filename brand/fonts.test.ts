/**
 * Polices de l'application (phase 5C.1) : auto-hébergées, sources épinglées, licences conservées.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRAND_DIR } from './scripts/tokens';

const ROOT = join(BRAND_DIR, '..');
const FONTS = join(ROOT, 'styles/fonts');
const css = readFileSync(join(ROOT, 'styles/fonts.css'), 'utf8');
const lock = JSON.parse(readFileSync(join(FONTS, 'fonts.lock.json'), 'utf8')) as {
  sources: Record<string, { integrity?: string; sha256?: string; version: string }>;
  files: Record<string, { sha256: string; bytes: number }>;
  documentFiles: Record<string, { sha256: string; bytes: number }>;
};
const onDisk = readdirSync(FONTS).filter(f => f.endsWith('.woff2')).sort();
const faces = [...css.matchAll(/@font-face \{([^}]+)\}/g)].map(m => ({
  family: /font-family: "([^"]+)"/.exec(m[1])![1],
  weight: /font-weight: (\d+)/.exec(m[1])?.[1],
  display: /font-display: (\w+)/.exec(m[1])?.[1],
  url: /url\("([^"]+)"\)/.exec(m[1])?.[1],
  range: /unicode-range: ([^;]+);/.exec(m[1])?.[1],
  body: m[1],
}));
const hosted = faces.filter(f => f.url);

describe('polices auto-hébergées', () => {
  it('fichiers présents = fichiers verrouillés, empreinte et taille identiques, format WOFF2', () => {
    expect(onDisk).toEqual(Object.keys(lock.files).sort());
    for (const [name, meta] of Object.entries(lock.files)) {
      const data = readFileSync(join(FONTS, name));
      expect(createHash('sha256').update(data).digest('hex'), name).toBe(meta.sha256);
      expect(data.length, name).toBe(meta.bytes);
      expect(data.subarray(0, 4).toString('latin1'), name).toBe('wOF2');
    }
  });

  it('sources épinglées par empreinte (paquets IBM, Newsreader du dépôt google/fonts)', () => {
    expect(lock.sources['plex-sans'].integrity).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);
    expect(lock.sources['plex-mono'].integrity).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);
    expect(lock.sources.newsreader.sha256).toMatch(/^[0-9a-f]{64}$/);
    // Les paquets de polices ne sont pas des dépendances de l'application
    const pkg = readFileSync(join(ROOT, 'package.json'), 'utf8');
    expect(pkg).not.toMatch(/@ibm\/plex|fontsource|newsreader/i);
  });

  it('chaque @font-face pointe un fichier local existant ; aucune adresse distante', () => {
    expect(hosted.map(f => f.url!.replace('./fonts/', '')).sort()).toEqual(onDisk);
    for (const f of hosted) {
      expect(f.url, f.family).toMatch(/^\.\/fonts\/[A-Za-z0-9-]+\.woff2$/);
      expect(existsSync(join(ROOT, 'styles', f.url!)), f.url).toBe(true);
    }
    expect(css).not.toMatch(/https?:|\/\/fonts\.|googleapis|gstatic|@import/);
  });

  it('font-display: swap et plage Unicode sur chaque police : le texte s\'affiche tout de suite, un fichier ne se charge que s\'il sert', () => {
    for (const f of hosted) {
      expect(f.display, f.url).toBe('swap');
      expect(f.range, f.url).toMatch(/^U\+[0-9A-F]{4}/);
    }
  });

  it('seules les graisses utilisées : Plex Sans 400, 500, 600 ; Plex Mono 400 ; Newsreader 500', () => {
    const weights = (family: string) => [...new Set(hosted.filter(f => f.family === family).map(f => f.weight))].sort();
    expect(weights('IBM Plex Sans')).toEqual(['400', '500', '600']);
    expect(weights('IBM Plex Mono')).toEqual(['400']);
    expect(weights('Newsreader')).toEqual(['500']);
    expect([...new Set(hosted.map(f => f.family))].sort()).toEqual(['IBM Plex Mono', 'IBM Plex Sans', 'Newsreader']);
    expect(css).not.toMatch(/font-style: italic/);
  });

  it('poids total borné, et moins de 40 Ko pour le premier affichage en français', () => {
    const total = onDisk.reduce((s, f) => s + statSync(join(FONTS, f)).size, 0);
    expect(total).toBeLessThan(300 * 1024);
    // Fichier préchargé : la graisse courante de l'interface, plage latine de base
    expect(lock.files['IBMPlexSans-Regular-Latin1.woff2'].bytes).toBeLessThan(40 * 1024);
  });

  it('nombres fr-FR : l\'espace fine insécable (U+202F) et le signe moins sont couverts par IBM Plex Sans', () => {
    const covers = (cp: number) => hosted.some(f => f.family === 'IBM Plex Sans' && f.weight === '400' && f.range!.split(', ').some(r => {
      const [a, b] = r.replace('U+', '').split('-').map(h => parseInt(h, 16));
      return cp >= a && cp <= (b ?? a);
    }));
    for (const cp of [0x202f, 0x00a0, 0x2212, 0x20ac, 0x00e9, 0x2264]) expect(covers(cp), `U+${cp.toString(16)}`).toBe(true);
  });

  it('police de repli ajustée aux métriques d\'IBM Plex Sans : pas de saut de mise en page au chargement', () => {
    const fallback = faces.find(f => f.family === 'Tessera Sans Fallback')!;
    expect(fallback.url).toBeUndefined();
    expect(fallback.body).toMatch(/src: local\("Arial"\)/);
    for (const prop of ['size-adjust', 'ascent-override', 'descent-override', 'line-gap-override']) expect(fallback.body).toMatch(new RegExp(`${prop}: \\d+(\\.\\d+)?%`));
  });

  it('polices des documents PDF : fichiers complets verrouillés, chargés à l\'export seulement, IBM Plex recopié tel quel', () => {
    const dir = join(FONTS, 'pdf');
    expect(readdirSync(dir).sort()).toEqual(Object.keys(lock.documentFiles).sort());
    expect(Object.keys(lock.documentFiles).sort()).toEqual(['IBMPlexSans-Regular.woff', 'IBMPlexSans-SemiBold.woff', 'Newsreader-Medium.woff']);
    for (const [name, meta] of Object.entries(lock.documentFiles)) {
      const data = readFileSync(join(dir, name));
      expect(createHash('sha256').update(data).digest('hex'), name).toBe(meta.sha256);
      expect(data.length, name).toBe(meta.bytes);
      expect(data.subarray(0, 4).toString('latin1'), name).toBe('wOFF');
      expect(data.readUInt32BE(4), name).toBe(0x00010000);   // contours TrueType : le moteur PDF ne lit pas le CFF
    }
    // Aucune feuille de style ne les référence : elles ne pèsent sur aucun affichage
    expect(css).not.toMatch(/fonts\/pdf\//);
    expect(Object.values(lock.documentFiles).reduce((s, f) => s + f.bytes, 0)).toBeLessThan(240 * 1024);
    // Nom réservé « Plex » : fichiers complets d'IBM recopiés octet pour octet
    expect(readFileSync(join(BRAND_DIR, 'scripts/fonts.py'), 'utf8')).toContain("tar.extractfile(f'package/fonts/complete/woff/{name}').read()");
  });

  it('licences OFL conservées à côté des polices embarquées', () => {
    for (const name of ['OFL-ibmplexsans.txt', 'OFL-ibmplexmono.txt', 'OFL-newsreader.txt']) {
      const text = readFileSync(join(BRAND_DIR, 'licenses', name), 'utf8');
      expect(text, name).toContain('SIL OPEN FONT LICENSE');
    }
    // Nom réservé « Plex » : les fichiers IBM sont recopiés tels quels, jamais modifiés ni renommés
    expect(readFileSync(join(BRAND_DIR, 'licenses/OFL-ibmplexsans.txt'), 'utf8')).toMatch(/Reserved Font Name "Plex"/);
    expect(readFileSync(join(BRAND_DIR, 'scripts/fonts.py'), 'utf8')).toContain("tar.extractfile(f'package/fonts/split/woff2/{name}').read()");
  });
});
