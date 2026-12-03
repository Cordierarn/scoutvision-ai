/**
 * Thème de l'interface : sombre par défaut, clair au choix, sans rechargement ; préférence gardée sur l'appareil,
 * hors des espaces de compte.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_THEMES, DEFAULT_THEME, THEME_STORAGE_KEY, ThemeEnv, applyTheme, currentTheme, isAppTheme, setTheme, storedTheme, subscribeTheme, toggleTheme } from './theme';
import { THEME_CANVAS } from './tokens.generated';
import { adoptLegacyOwnerData } from '../services/userStorage';

/** Page et stockage factices */
function fakeEnv(saved: Record<string, string> = {}, opts: { failRead?: boolean; failWrite?: boolean; meta?: boolean } = {}) {
  const attrs: Record<string, string> = {}, meta: Record<string, string> = {}, store = { ...saved };
  const writes: [string, string][] = [];
  const env: ThemeEnv = {
    document: {
      documentElement: { getAttribute: k => attrs[k] ?? null, setAttribute: (k, v) => { attrs[k] = v; } },
      querySelector: sel => (sel === 'meta[name="theme-color"]' && opts.meta !== false ? { setAttribute: (k: string, v: string) => { meta[k] = v; } } : null),
    },
    storage: {
      getItem: k => { if (opts.failRead) throw new Error('lecture refusée'); return store[k] ?? null; },
      setItem: (k, v) => { if (opts.failWrite) throw new Error('quota dépassé'); store[k] = v; writes.push([k, v]); },
    },
  };
  return { env, attrs, meta, store, writes };
}

describe('thème par défaut et préférence', () => {
  it('deux thèmes d\'application, sombre par défaut ; le thème papier n\'en est pas un', () => {
    expect([...APP_THEMES]).toEqual(['dark', 'light']);
    expect(DEFAULT_THEME).toBe('dark');
    expect(isAppTheme('paper')).toBe(false);
    for (const v of [null, undefined, '', 'Dark', 1, {}, 'light ']) expect(isAppTheme(v), String(v)).toBe(false);
  });

  it('sans préférence : sombre ; préférence valide : appliquée ; valeur inconnue : ignorée', () => {
    expect(currentTheme(fakeEnv().env)).toBe('dark');
    expect(currentTheme(fakeEnv({ [THEME_STORAGE_KEY]: 'light' }).env)).toBe('light');
    for (const bad of ['paper', 'clair', '{"theme":"light"}', '']) {
      const { env } = fakeEnv({ [THEME_STORAGE_KEY]: bad });
      expect(storedTheme(env), bad).toBeNull();
      expect(currentTheme(env), bad).toBe('dark');
    }
  });

  it('l\'attribut posé sur la racine fait foi (thème réellement affiché), s\'il est valide', () => {
    const a = fakeEnv({ [THEME_STORAGE_KEY]: 'light' });
    a.attrs['data-theme'] = 'dark';
    expect(currentTheme(a.env)).toBe('dark');
    a.attrs['data-theme'] = 'paper';
    expect(currentTheme(a.env)).toBe('light');
  });

  it('stockage refusé ou absent (navigation privée, rendu serveur) : thème par défaut, aucune erreur', () => {
    expect(currentTheme(fakeEnv({ [THEME_STORAGE_KEY]: 'light' }, { failRead: true }).env)).toBe('dark');
    expect(currentTheme({ document: null, storage: null })).toBe('dark');
    expect(storedTheme({ document: null, storage: null })).toBeNull();
    expect(() => applyTheme('light', { document: null, storage: null })).not.toThrow();
    // Sans navigateur (tests, rendu serveur) : valeurs par défaut
    expect(currentTheme()).toBe('dark');
  });
});

describe('changement de thème', () => {
  it('setTheme : attribut de la racine, couleur de barre et préférence, sans rechargement', () => {
    const f = fakeEnv();
    setTheme('light', f.env);
    expect(f.attrs['data-theme']).toBe('light');
    expect(f.meta.content).toBe(THEME_CANVAS.light);
    expect(f.writes).toEqual([[THEME_STORAGE_KEY, 'light']]);
    expect(currentTheme(f.env)).toBe('light');
    setTheme('dark', f.env);
    expect(f.attrs['data-theme']).toBe('dark');
    expect(f.meta.content).toBe(THEME_CANVAS.dark);
    expect(f.store[THEME_STORAGE_KEY]).toBe('dark');
  });

  it('toggleTheme alterne sombre et clair ; la préférence survit à un rechargement', () => {
    const f = fakeEnv();
    toggleTheme(f.env);
    expect(currentTheme(f.env)).toBe('light');
    // Rechargement : nouvelle page (attribut vide), même stockage
    const reloaded = fakeEnv(f.store);
    expect(currentTheme(reloaded.env)).toBe('light');
    toggleTheme(reloaded.env);
    expect(reloaded.store[THEME_STORAGE_KEY]).toBe('dark');
  });

  it('valeur refusée : rien n\'est appliqué ni enregistré', () => {
    const f = fakeEnv();
    setTheme('paper' as never, f.env);
    expect(f.attrs['data-theme']).toBeUndefined();
    expect(f.writes).toEqual([]);
  });

  it('écriture impossible (quota, stockage bloqué) : le thème reste appliqué pour la page', () => {
    const f = fakeEnv({}, { failWrite: true });
    expect(() => setTheme('light', f.env)).not.toThrow();
    expect(f.attrs['data-theme']).toBe('light');
    expect(f.writes).toEqual([]);
  });

  it('page sans balise theme-color : le thème s\'applique quand même', () => {
    const f = fakeEnv({}, { meta: false });
    expect(() => setTheme('light', f.env)).not.toThrow();
    expect(f.attrs['data-theme']).toBe('light');
  });

  it('les composants abonnés sont prévenus à chaque changement, plus après désabonnement', () => {
    const f = fakeEnv(), listener = vi.fn();
    const off = subscribeTheme(listener);
    setTheme('light', f.env);
    toggleTheme(f.env);
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    setTheme('light', f.env);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('isolation des comptes', () => {
  const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');

  it('une seule clé, hors des espaces de compte, et seulement « dark » ou « light »', () => {
    // Les espaces de compte et les données historiques sont préfixés scoutvision_ : la clé du thème ne l'est pas,
    // donc ni la reprise des données d'un compte ni le changement de compte ne la lisent, ne la copient ni ne l'effacent
    expect(THEME_STORAGE_KEY).toBe('tessera.theme');
    expect(THEME_STORAGE_KEY.startsWith('scoutvision')).toBe(false);
    expect(read('services/userStorage.ts')).not.toContain(THEME_STORAGE_KEY);
    const f = fakeEnv({ 'scoutvision_watchlist': '[1]', 'scoutvision_watchlist::compte-fictif': '[2]' });
    setTheme('light', f.env);
    toggleTheme(f.env);
    expect(f.writes.every(([k, v]) => k === THEME_STORAGE_KEY && (v === 'dark' || v === 'light'))).toBe(true);
    expect(f.store['scoutvision_watchlist']).toBe('[1]');
    expect(f.store['scoutvision_watchlist::compte-fictif']).toBe('[2]');
  });

  it('reprise des données d\'un compte : la préférence de thème n\'entre dans aucun espace de compte', () => {
    const data = new Map<string, string>([['scoutvision_watchlist', '[1]'], [THEME_STORAGE_KEY, 'light']]);
    const storage = {
      get length() { return data.size; },
      key: (i: number) => [...data.keys()][i] ?? null,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => { data.set(k, v); },
      removeItem: (k: string) => { data.delete(k); },
      clear: () => data.clear(),
    } as Storage;
    expect(adoptLegacyOwnerData('compte-fictif', storage)).toBe(1);
    expect(data.get('scoutvision_watchlist::compte-fictif')).toBe('[1]');
    expect([...data.keys()].filter(k => k.startsWith(THEME_STORAGE_KEY))).toEqual([THEME_STORAGE_KEY]);
    expect(data.get(THEME_STORAGE_KEY)).toBe('light');
  });

  it('le thème ne touche ni aux cookies, ni au réseau, ni à la session', () => {
    for (const rel of ['theme/theme.ts', 'theme/boot.js', 'hooks/useTheme.ts', 'components/ui/ThemeToggle.tsx']) {
      expect(read(rel), rel).not.toMatch(/document\.cookie|fetch\(|XMLHttpRequest|sessionStorage|\/api\//);
    }
  });
});
