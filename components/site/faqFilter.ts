/**
 * Tessera - recherche dans les questions fréquentes (page Démarrer), fonctions pures
 *
 * Importé par site.ts : aucun code ni aucune donnée de l'application ici (test de frontière,
 * server/site/site.test.ts). Recherche sans accents ni casse ; tous les mots demandés doivent figurer.
 */

/** Texte comparable : minuscules, sans accents, apostrophes et espaces normalisés */
export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'«»"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Vrai si chaque mot de la recherche figure dans le texte ; une recherche vide garde tout */
export function faqMatches(text: string, query: string): boolean {
  const words = normalizeText(query).split(' ').filter(Boolean);
  if (words.length === 0) return true;
  const haystack = normalizeText(text);
  return words.every(w => haystack.includes(w));
}

/** Décompte annoncé : vide sans recherche, sinon « N question(s) sur M » */
export function faqCountText(shown: number, total: number, query: string): string {
  if (!normalizeText(query)) return '';
  return `${shown} question${shown > 1 ? 's' : ''} sur ${total}`;
}
