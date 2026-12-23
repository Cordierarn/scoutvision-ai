/**
 * Tessera - fiche joueur : sections et faits d'identité (présentation seulement, aucun calcul de modèle)
 */
import { PlayerData } from '../../types';
import { footLabel, positionName } from '../../utils/labels';

/** Sections de la fiche, dans l'ordre de lecture ; `short` : libellé de la barre de sections sur petit écran */
export const PROFILE_SECTIONS = [
  { id: 'fiche-apercu', label: 'Vue d\'ensemble', short: 'Aperçu' },
  { id: 'fiche-analyse', label: 'Analyse statistique', short: 'Analyse' },
  { id: 'fiche-tactique', label: 'Profil tactique', short: 'Tactique' },
  { id: 'fiche-historique', label: 'Développement et historique', short: 'Historique' },
  { id: 'fiche-rapport', label: 'Rapport', short: 'Rapport' },
  { id: 'fiche-metriques', label: 'Toutes les métriques', short: 'Métriques' },
] as const;

export type ProfileSectionId = (typeof PROFILE_SECTIONS)[number]['id'];

export interface HeroFact {
  id: string;
  label: string;
  /** null : donnée absente, affichée « N/D » */
  value: string | null;
  sub?: string;
}

/** Date ISO (AAAA-MM-JJ) au format français ; la chaîne telle quelle si elle n'a pas cette forme */
export function frenchDate(value: unknown): string | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const s = String(value);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
}

const capitalize = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Sous-titre d'un fait retenu par le serveur faute de droit de données confirmé (aucune offre ne l'ouvre) */
export const WITHHELD_FACT = 'Indisponible pour le moment';

/**
 * Faits d'identité de l'en-tête : poste, meilleur rôle, âge, minutes, taille, pied ; jamais de valeur inventée
 * (valeur absente : « N/D »). Taille, pied et date de naissance viennent de Transfermarkt : depuis la phase 5F
 * (droits version 4), le serveur les remet à null à tout compte client tant que le droit n'est pas confirmé
 * (`players.bio`). `bio` faux : le fait dit pourquoi il manque, sans renvoyer vers une offre. L'âge reste affiché.
 */
export function heroFacts(player: PlayerData, bestRole: { name: string; index: number } | undefined, bio = true): HeroFact[] {
  const minutes = typeof player['Minutes played'] === 'number' ? player['Minutes played'] as number : null;
  const share = typeof player['Minutes share'] === 'number' ? player['Minutes share'] as number : null;
  const age = typeof player.Age === 'number' ? player.Age : null;
  return [
    { id: 'poste', label: 'Poste', value: player.Position ? positionName(player.Position) : null },
    { id: 'role', label: 'Rôle principal', value: bestRole?.name ?? null, sub: bestRole ? `Indice du rôle ${bestRole.index}/100` : undefined },
    { id: 'age', label: 'Âge', value: age !== null ? `${age} ans` : null, sub: bio ? frenchDate(player['Birth date']) : undefined },
    { id: 'minutes', label: 'Minutes', value: minutes !== null ? minutes.toLocaleString('fr-FR') : null, sub: share !== null ? `${Math.round(share * 100)} % des minutes de l'équipe` : undefined },
    bio ? { id: 'taille', label: 'Taille', value: typeof player.Height === 'number' ? `${player.Height} cm` : null } : { id: 'taille', label: 'Taille', value: null, sub: WITHHELD_FACT },
    bio ? { id: 'pied', label: 'Pied fort', value: player.Foot ? capitalize(footLabel(player.Foot)) : null } : { id: 'pied', label: 'Pied fort', value: null, sub: WITHHELD_FACT },
  ];
}

/**
 * Évolution sur un an : la ligne n'est comparable que si les deux saisons ont une valeur numérique.
 * Le calcul existant compte une valeur absente pour 0 ; l'affichage montre alors « N/D » sans écart
 * (bogue corrigé en phase 5C.3B : une valeur absente apparaissait comme 0 avec un faux écart).
 */
export function evolutionComparable(current: PlayerData, previous: PlayerData, key: string): boolean {
  return typeof current[key] === 'number' && typeof previous[key] === 'number';
}
