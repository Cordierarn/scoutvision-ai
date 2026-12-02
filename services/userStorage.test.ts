import { afterEach, describe, expect, it } from 'vitest';
import { adoptLegacyOwnerData, scopedKey, setStorageNamespace, userStorage } from './userStorage';

/** localStorage minimal en mémoire */
class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
  keys() { return [...this.m.keys()].sort(); }
}

afterEach(() => setStorageNamespace('__aucun__!'));   // espace invalide : retour à « aucun espace »

describe('stockage local séparé par compte', () => {
  it('propriétaire historique : clés d\'origine (données existantes visibles, rien déplacé)', () => {
    const base = new MemoryStorage();
    base.setItem('scoutvision_watchlist', '[1]');
    setStorageNamespace('');
    expect(userStorage(base)!.getItem('scoutvision_watchlist')).toBe('[1]');
    expect(scopedKey('scoutvision_watchlist')).toBe('scoutvision_watchlist');
  });

  it('deux comptes dans le même navigateur : chacun ne voit que ses données, jamais celles du propriétaire', () => {
    const base = new MemoryStorage();
    base.setItem('scoutvision_watchlist', '["proprio"]');
    setStorageNamespace('s-compteA');
    const a = userStorage(base)!;
    expect(a.getItem('scoutvision_watchlist')).toBeNull();
    a.setItem('scoutvision_watchlist', '["A"]');
    setStorageNamespace('l-compteB');
    const b = userStorage(base)!;
    expect(b.getItem('scoutvision_watchlist')).toBeNull();
    b.setItem('scoutvision_watchlist', '["B"]');
    setStorageNamespace('s-compteA');
    expect(userStorage(base)!.getItem('scoutvision_watchlist')).toBe('["A"]');
    setStorageNamespace('');
    expect(userStorage(base)!.getItem('scoutvision_watchlist')).toBe('["proprio"]');
  });

  it('aucun espace fixé (avant la vérification de session) ou espace invalide : lecture vide, écriture ignorée', () => {
    const base = new MemoryStorage();
    base.setItem('scoutvision_watchlist', '["proprio"]');
    setStorageNamespace('../../evil');
    const s = userStorage(base)!;
    expect(s.getItem('scoutvision_watchlist')).toBeNull();
    s.setItem('scoutvision_watchlist', 'x');
    expect(base.keys()).toEqual(['scoutvision_watchlist']);
  });

  it('suppression limitée à l\'espace courant', () => {
    const base = new MemoryStorage();
    base.setItem('scoutvision_watchlist', '["proprio"]');
    setStorageNamespace('s-compteA');
    const s = userStorage(base)!;
    s.setItem('scoutvision_watchlist', '["A"]');
    s.removeItem!('scoutvision_watchlist');
    expect(base.keys()).toEqual(['scoutvision_watchlist']);
  });
});

describe('propriétaire connecté par Supabase : reprise des données du navigateur', () => {
  it('copie unique (jamais déplacée ni supprimée), clés de l\'application seulement, espace déjà rempli respecté', () => {
    const base = new MemoryStorage();
    base.setItem('scoutvision_watchlist', '["proprio"]');
    base.setItem('scoutvision_scout_reports_v1', '[]');
    base.setItem('scoutvision.betting.bankroll', '300');
    base.setItem('autre_site', 'x');
    base.setItem('scoutvision_saved_filters_v1::s-owner', 'déjà là');
    base.setItem('scoutvision_saved_filters_v1', 'ancien');
    expect(adoptLegacyOwnerData('s-owner', base)).toBe(3);
    expect(base.getItem('scoutvision_watchlist::s-owner')).toBe('["proprio"]');
    expect(base.getItem('scoutvision.betting.bankroll::s-owner')).toBe('300');
    expect(base.getItem('scoutvision_saved_filters_v1::s-owner')).toBe('déjà là');
    expect(base.getItem('autre_site::s-owner')).toBeNull();
    // Originaux intacts ; deuxième appel sans effet
    expect(base.getItem('scoutvision_watchlist')).toBe('["proprio"]');
    expect(adoptLegacyOwnerData('s-owner', base)).toBe(0);
  });

  it('espace vide ou invalide : rien', () => {
    const base = new MemoryStorage();
    base.setItem('scoutvision_watchlist', '1');
    expect(adoptLegacyOwnerData('', base)).toBe(0);
    expect(adoptLegacyOwnerData('../x', base)).toBe(0);
    expect(base.keys()).toEqual(['scoutvision_watchlist']);
  });
});
