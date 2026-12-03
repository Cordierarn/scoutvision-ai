/**
 * Tessera - état de la coque (barre latérale réduite, tiroir de navigation), hors React pour rester testable
 *
 * - Barre latérale réduite : préférence du compte sur cet appareil, lue et écrite par `userStorage()` comme les
 *   autres réglages (clé historique en `scoutvision.`, conservée).
 * - Tiroir : la boîte de dialogue native du navigateur (`<dialog>.showModal()`) fournit le piège de focus, la
 *   fermeture par Échap et le blocage de l'arrière-plan ; ces fonctions n'ajoutent que l'ordre des appels et le
 *   retour du focus sur le bouton qui a ouvert le tiroir.
 */
import { StorageLike, userStorage } from '../../services/userStorage';

export const SIDEBAR_KEY = 'scoutvision.shell.sidebar';
/** Largeur à partir de laquelle la barre latérale peut être développée ; en dessous, le tiroir porte les libellés */
export const DESKTOP_QUERY = '(min-width: 1024px)';

export function readSidebarCollapsed(storage: StorageLike | null = userStorage()): boolean {
  try { return storage?.getItem(SIDEBAR_KEY) === 'collapsed'; } catch { return false; }
}

export function writeSidebarCollapsed(collapsed: boolean, storage: StorageLike | null = userStorage()): void {
  try { storage?.setItem(SIDEBAR_KEY, collapsed ? 'collapsed' : 'expanded'); } catch { /* stockage indisponible : préférence non gardée */ }
}

export interface DialogLike { open: boolean; showModal(): void; close(): void }
export interface FocusLike { focus(): void }

/** Ouvre le tiroir en boîte modale (sans effet s'il l'est déjà) */
export function openDrawer(dialog: DialogLike | null): void {
  if (dialog && !dialog.open) dialog.showModal();
}

/** Ferme le tiroir et rend le focus au bouton qui l'a ouvert */
export function closeDrawer(dialog: DialogLike | null, trigger: FocusLike | null): void {
  if (dialog?.open) dialog.close();
  trigger?.focus();
}

