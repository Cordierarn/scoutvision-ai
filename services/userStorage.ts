/**
 * Tessera - stockage local du navigateur, séparé par compte
 *
 * Liste de suivi, dossiers de scouting, filtres enregistrés, rôles personnalisés, colonnes et réglages du
 * Labo paris vivent encore dans localStorage (la persistance en base viendra plus tard). Pour que deux comptes
 * utilisant le même navigateur ne voient jamais les données l'un de l'autre, chaque clé est suffixée par
 * l'espace du compte connecté, fourni par le serveur (/api/auth/session) :
 *   - '' : propriétaire historique (comptes de l'environnement) : clés d'origine, aucune donnée déplacée ;
 *   - 'l-…' / 's-…' : autre compte historique / compte Supabase : clés « nom::espace », vides au départ.
 * La déconnexion n'efface rien (aucune perte de données) : les données d'un compte restent dans ce navigateur,
 * invisibles pour les autres comptes dans l'application. Limite connue : elles restent lisibles par qui ouvre
 * les outils du navigateur sur cet appareil, jusqu'à leur stockage en base.
 *
 * Tant qu'aucun espace n'est fixé (avant la vérification de session), l'accès est refusé : lecture vide,
 * écriture ignorée. Jamais de repli sur l'espace du propriétaire.
 */

export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem?(k: string): void }

const NAMESPACE_PATTERN = /^[A-Za-z0-9_-]{0,40}$/;
/** Préfixes des clés de Tessera (toutes historiques, conservées) */
const APP_KEY_PREFIXES = ['scoutvision_', 'scoutvision.'];
/** Marque d'une copie déjà faite pour un espace (jamais refaite) */
const ADOPTED_MARK = 'tessera_adopted_legacy_data';

let namespace: string | null = null;

const browserStorage = (): Storage | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};

/** Espace du compte connecté (appelé une fois la session vérifiée) */
export function setStorageNamespace(ns: string): void {
  namespace = NAMESPACE_PATTERN.test(ns) ? ns : null;
}

export const currentStorageNamespace = () => namespace;

/** Clé réelle d'une clé de l'application pour l'espace courant ; null si aucun espace n'est fixé */
export function scopedKey(key: string, ns: string | null = namespace): string | null {
  if (ns === null) return null;
  return ns === '' ? key : `${key}::${ns}`;
}

/** Stockage de l'espace courant (même interface que localStorage, pour les modules existants) */
export function userStorage(base: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null = browserStorage()): StorageLike | null {
  if (!base) return null;
  return {
    getItem: k => { const key = scopedKey(k); return key === null ? null : base.getItem(key); },
    setItem: (k, v) => { const key = scopedKey(k); if (key !== null) base.setItem(key, v); },
    removeItem: k => { const key = scopedKey(k); if (key !== null) base.removeItem(key); },
  };
}

/**
 * Propriétaire connecté par Supabase Auth : copie unique (jamais un déplacement ni une suppression) des données
 * existantes du navigateur (clés d'origine du propriétaire historique) vers son espace, si celui-ci est encore
 * vide. Renvoie le nombre de clés copiées.
 */
export function adoptLegacyOwnerData(ns: string, base: Storage | null = browserStorage()): number {
  if (!base || !ns || !NAMESPACE_PATTERN.test(ns)) return 0;
  try {
    const adopted = (base.getItem(ADOPTED_MARK) ?? '').split(',');
    if (adopted.includes(ns)) return 0;
    const keys: string[] = [];
    for (let i = 0; i < base.length; i++) {
      const k = base.key(i);
      if (k && !k.includes('::') && APP_KEY_PREFIXES.some(p => k.startsWith(p))) keys.push(k);
    }
    let copied = 0;
    for (const k of keys) {
      const target = `${k}::${ns}`;
      if (base.getItem(target) !== null) continue;
      const v = base.getItem(k);
      if (v !== null) { base.setItem(target, v); copied++; }
    }
    base.setItem(ADOPTED_MARK, [...adopted.filter(Boolean), ns].join(','));
    return copied;
  } catch {
    return 0;
  }
}
