/**
 * Tessera - typographie française du balisage des pages publiques (appliquée au rendu serveur)
 *
 * Le texte des pages est écrit avec des espaces ordinaires ; le navigateur pouvait donc renvoyer « : », « ? » ou « % »
 * en début de ligne, couper « 2025-26 » sur son trait d'union, séparer « sur » de « 12 », « 4 » de « sur 5 » ou
 * « 2 140 » de « minutes » (relectures visuelles de la phase 5D-R, de 320 à 1 440 px). Cette passe ne change aucun
 * mot : elle remplace, dans le texte seulement (jamais dans une balise ni un attribut), l'espace qui précède une
 * ponctuation double par une espace insécable, et regroupe les nombres qui ne doivent pas être coupés : plage ou
 * rapport (« 31 à 69 », « 4 sur 5 »), préposition ou mot qui annonce un nombre (« sur 12 », « par 90 »,
 * « bande 80-100 »), nombre et son unité (« 2 140 minutes », « 24 matchs »). Un nombre écrit dans une autre balise
 * que le mot qui le suit (« <strong>77</strong> sur 100 ») reçoit son espace insécable dans le composant.
 *
 * - Le point médian des énumérations (« Milieu central · Division A ») reste en fin de ligne, jamais en début.
 * - Espace insécable U+00A0 (même largeur qu'une espace, sous-ensemble Latin-1 des polices) : l'espace fine U+202F
 *   chargerait un fichier de police de plus (test des glyphes de components/site/marketing.test.tsx).
 * - Plages de nombres (saison 2025-26, bande 80-100) : enveloppe `.site-nobr` (styles/site.css), le trait d'union
 *   insécable U+2011 étant lui aussi hors du sous-ensemble ; jamais dans un SVG, où un <span> n'a pas de sens.
 */

const NBSP = '\u00a0';

/** Texte d'un nœud (déjà échappé par React) : espaces insécables, sans balise ajoutée */
export function frenchSpacing(text: string): string {
  return text
    .replace(/ (?=[:;!?»%·])/g, NBSP)
    .replace(/« /g, `«${NBSP}`)
    .replace(/(\d) (à|sur) (?=\d)/g, `$1${NBSP}$2${NBSP}`)
    .replace(/\b(sur|par|bande) (?=\d)/g, `$1${NBSP}`)
    .replace(/(\d) (?=(?:minutes|matchs)\b)/g, `$1${NBSP}`);
}

/** Balisage statique d'une page : espaces insécables dans le texte, plages de nombres insécables hors des SVG */
export function frenchTypography(html: string): string {
  let svg = 0;
  return html.replace(/(<[^>]*>)|([^<]+)/g, (_m, tag: string | undefined, text: string | undefined) => {
    if (tag) {
      if (/^<svg\b/i.test(tag)) svg += 1;
      else if (/^<\/svg>/i.test(tag)) svg -= 1;
      return tag;
    }
    const spaced = frenchSpacing(text!);
    return svg > 0 ? spaced : spaced.replace(/\b\d+(?:-\d+)+\b/g, '<span class="site-nobr">$&</span>');
  });
}
