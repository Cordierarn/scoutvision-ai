/** État de la coque : préférence de barre latérale par compte, ouverture et fermeture du tiroir, retour du focus */
import { afterEach, describe, expect, it } from 'vitest';
import { setStorageNamespace, userStorage } from '../../services/userStorage';
import { closeDrawer, openDrawer, readSidebarCollapsed, SIDEBAR_KEY, writeSidebarCollapsed } from './shellState';

const memory = () => {
  const map = new Map<string, string>();
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); } };
};

const fakeDialog = (open = false) => {
  const calls: string[] = [];
  const dialog = { open, showModal() { calls.push('showModal'); dialog.open = true; }, close() { calls.push('close'); dialog.open = false; } };
  return { dialog, calls };
};

describe('barre latérale réduite : préférence gardée', () => {
  afterEach(() => setStorageNamespace('__invalide__ !'));

  it('développée par défaut, puis relue telle qu\'écrite', () => {
    const store = memory();
    expect(readSidebarCollapsed(store)).toBe(false);
    writeSidebarCollapsed(true, store);
    expect(readSidebarCollapsed(store)).toBe(true);
    writeSidebarCollapsed(false, store);
    expect(readSidebarCollapsed(store)).toBe(false);
  });

  it('une valeur inattendue ou un stockage absent laisse la barre développée', () => {
    const store = memory();
    store.setItem(SIDEBAR_KEY, 'n\'importe quoi');
    expect(readSidebarCollapsed(store)).toBe(false);
    expect(readSidebarCollapsed(null)).toBe(false);
    expect(() => writeSidebarCollapsed(true, null)).not.toThrow();
  });

  it('un stockage qui refuse l\'accès ne casse pas la coque', () => {
    const broken = { getItem: () => { throw new Error('refusé'); }, setItem: () => { throw new Error('refusé'); } };
    expect(readSidebarCollapsed(broken)).toBe(false);
    expect(() => writeSidebarCollapsed(true, broken)).not.toThrow();
  });

  it('la préférence est séparée par compte : un autre espace ne la voit pas', () => {
    const base = memory();
    setStorageNamespace('s-compte-a');
    writeSidebarCollapsed(true, userStorage(base));
    expect([...base.map.keys()]).toEqual([`${SIDEBAR_KEY}::s-compte-a`]);
    setStorageNamespace('s-compte-b');
    expect(readSidebarCollapsed(userStorage(base))).toBe(false);
    setStorageNamespace('s-compte-a');
    expect(readSidebarCollapsed(userStorage(base))).toBe(true);
  });
});

describe('tiroir : ouverture, fermeture et focus', () => {
  it('s\'ouvre en boîte modale, une seule fois', () => {
    const { dialog, calls } = fakeDialog();
    openDrawer(dialog);
    openDrawer(dialog);
    expect(calls).toEqual(['showModal']);
    expect(dialog.open).toBe(true);
  });

  it('à la fermeture, le focus revient au bouton qui a ouvert le tiroir, après la fermeture', () => {
    const { dialog, calls } = fakeDialog(true);
    closeDrawer(dialog, { focus: () => calls.push('focus') });
    expect(calls).toEqual(['close', 'focus']);
    expect(dialog.open).toBe(false);
  });

  it('déjà fermé par Échap (fermeture native) : pas de second appel, le focus revient quand même', () => {
    const { dialog, calls } = fakeDialog(false);
    closeDrawer(dialog, { focus: () => calls.push('focus') });
    expect(calls).toEqual(['focus']);
  });

  it('sans élément (avant le montage) : aucun effet, aucune erreur', () => {
    expect(() => { openDrawer(null); closeDrawer(null, null); }).not.toThrow();
  });
});
