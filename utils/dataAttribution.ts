/**
 * Tessera - mentions des sources des données football (phase 5F)
 *
 * Source unique des mentions affichées dans l'application, les pages publiques et le rapport PDF. PitchAPI fournit
 * les statistiques, les matchs, les photos de joueurs et les logos de clubs ; les droits d'image et les marques des
 * photos et logos appartiennent à leurs titulaires (registre des droits : docs/launch/data-rights.json). Ces mentions
 * ne valent pas licence : la forme exacte exigée par le fournisseur reste à confirmer (porte DR-PITCHAPI-TERMS).
 */

/** Mention courte (navigation de l'application) */
export const DATA_SOURCE_SHORT = 'Données football : PitchAPI';

/** Mention des pages publiques */
export const DATA_ATTRIBUTION = `${DATA_SOURCE_SHORT}. Photos et logos : propriété de leurs titulaires.`;

/** Mention imprimée dans chaque rapport PDF */
export const DATA_SOURCES_NOTE = 'Sources : statistiques, matchs, photos et logos fournis par PitchAPI ; photos et logos restent la propriété de leurs titulaires. Percentiles, indices, modèles et projections calculés par Tessera.';
