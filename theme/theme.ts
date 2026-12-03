/**
 * Tessera - thème de l'interface (sombre par défaut, clair)
 *
 * Le thème est un attribut de la racine : <html data-theme="dark|light">. Les variables CSS générées depuis les
 * jetons (brand/tokens/build/tessera.css) font le reste ; changer de thème ne recharge rien et ne rend à nouveau
 * que les rares composants qui lisent une valeur concrète (canvas 2D, logo).
 *
 * theme/boot.js pose l'attribut avant le premier rendu (aucun éclair du mauvais thème) ; ce module prend le
 * relais : lecture, changement, préférence enregistrée, synchronisation entre onglets.
 *
 * Préférence : réglage de l'appareil, pas du compte. Elle doit s'appliquer avant la connexion (page de
 * connexion) et ne contient que « dark » ou « light » : elle vit donc hors des espaces de compte de
 * services/userStorage, sous une clé que la reprise des données d'un compte ne lit ni ne copie jamais. Une valeur
 * inconnue ou un stockage refusé donnent le thème par défaut, sans erreur. Le thème papier n'est pas un thème
 * d'application : il se pose sur un sous-arbre avec la classe .ts-theme-paper (rapports, exports).
 */

import { APP_THEMES, AppTheme, DEFAULT_THEME, THEME_CANVAS, THEME_STORAGE_KEY } from './tokens.generated';

export type { AppTheme };
export { APP_THEMES, DEFAULT_THEME, THEME_STORAGE_KEY };

export const isAppTheme = (v: unknown): v is AppTheme => typeof v === 'string' && (APP_THEMES as readonly string[]).includes(v);

interface ThemeRoot { getAttribute(name: string): string | null; setAttribute(name: string, value: string): void }
interface ThemeDocument { documentElement: ThemeRoot; querySelector(selector: string): { setAttribute(name: string, value: string): void } | null }
type ThemeStorage = Pick<Storage, 'getItem' | 'setItem'>;
export interface ThemeEnv { document: ThemeDocument | null; storage: ThemeStorage | null }

const browserEnv = (): ThemeEnv => {
  const doc = typeof document === 'undefined' ? null : document;
  let storage: ThemeStorage | null = null;
  try { storage = typeof localStorage === 'undefined' ? null : localStorage; } catch { storage = null; }
  return { document: doc, storage };
};

/** Préférence enregistrée sur cet appareil ; null sans préférence valide ou si le stockage est refusé */
export function storedTheme(env: ThemeEnv = browserEnv()): AppTheme | null {
  try { const v = env.storage?.getItem(THEME_STORAGE_KEY); return isAppTheme(v) ? v : null; } catch { return null; }
}

/** Thème affiché : l'attribut posé sur la racine, sinon la préférence enregistrée, sinon le thème par défaut */
export function currentTheme(env: ThemeEnv = browserEnv()): AppTheme {
  const attr = env.document?.documentElement.getAttribute('data-theme');
  return isAppTheme(attr) ? attr : storedTheme(env) ?? DEFAULT_THEME;
}

/** Pose le thème sur la racine et accorde la couleur de la barre du navigateur */
export function applyTheme(theme: AppTheme, env: ThemeEnv = browserEnv()): void {
  if (!env.document) return;
  env.document.documentElement.setAttribute('data-theme', theme);
  env.document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_CANVAS[theme]);
}

const listeners = new Set<() => void>();

/** Change de thème sans recharger la page et enregistre la préférence (échec d'écriture sans conséquence) */
export function setTheme(theme: AppTheme, env: ThemeEnv = browserEnv()): void {
  if (!isAppTheme(theme)) return;
  applyTheme(theme, env);
  try { env.storage?.setItem(THEME_STORAGE_KEY, theme); } catch { /* stockage plein ou refusé : le thème reste appliqué */ }
  listeners.forEach(l => l());
}

export const toggleTheme = (env: ThemeEnv = browserEnv()): void => setTheme(currentTheme(env) === 'dark' ? 'light' : 'dark', env);

/** Abonnement (useSyncExternalStore) ; suit aussi un changement fait dans un autre onglet */
export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== THEME_STORAGE_KEY) return;
    applyTheme(isAppTheme(e.newValue) ? e.newValue : DEFAULT_THEME);
    listener();
  };
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}
