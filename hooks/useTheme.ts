import { useSyncExternalStore } from 'react';
import { AppTheme, DEFAULT_THEME, currentTheme, setTheme, subscribeTheme, toggleTheme } from '../theme/theme';

/** Thème courant de l'interface et ses actions ; le rendu serveur et les tests voient le thème par défaut */
export function useTheme(): { theme: AppTheme; setTheme: (t: AppTheme) => void; toggleTheme: () => void } {
  const theme = useSyncExternalStore(subscribeTheme, () => currentTheme(), () => DEFAULT_THEME);
  return { theme, setTheme: t => setTheme(t), toggleTheme: () => toggleTheme() };
}
