/**
 * ScoutVision - état de l'Analyse d'équipe conservé au retour d'une fiche joueur
 * (module : survit au démontage de la page). Le Recrutement a son propre état.
 */

import { DEFAULT_SHOT_FILTERS, ShotFilters, ShotSide } from '../../utils/teamShots';
import { DEFAULT_NETWORK_FILTERS, NetworkFilters } from '../../utils/passNetwork';

export type TeamTab = 'STYLE' | 'LINEUP' | 'NETWORK' | 'SQUAD' | 'SHOTS';
export const TEAM_TABS: { key: TeamTab; label: string }[] = [
  { key: 'STYLE', label: 'Vue d\'ensemble' },
  { key: 'LINEUP', label: 'Onze & formations' },
  { key: 'NETWORK', label: 'Réseau de passes' },
  { key: 'SQUAD', label: 'Effectif & profondeur' },
  { key: 'SHOTS', label: 'Tirs' },
];

/** Terrain ou liste (alternative textuelle, lisible sur téléphone) pour le onze et le réseau de passes */
export type PitchMode = 'pitch' | 'list';

export type SquadSortKey = 'Player' | 'Age' | 'Position' | 'Minutes played' | 'Goals' | 'xG' | 'xA' | 'Rating pct' | 'Market value' | 'Contract expires';

export interface TeamMemory {
  team: string;                                  // clé « équipe · compétition saison »
  tab: TeamTab;
  formation: Record<string, string>;             // formation choisie par équipe
  slot: Record<string, number>;                  // case choisie par équipe (numéro de case)
  network: NetworkFilters;                       // filtres du réseau de passes
  networkPlayer: Record<string, string>;         // joueur choisi dans le réseau, par équipe (Player ID)
  lineupMode: PitchMode;
  networkMode: PitchMode;
  shotSide: ShotSide;
  shotFilters: ShotFilters;
  squadSort: { key: SquadSortKey; dir: 'asc' | 'desc' };
  scroll: Partial<Record<TeamTab, number>>;      // défilement par onglet (équipe courante)
}

export const teamMemory: TeamMemory = {
  team: '',
  tab: 'STYLE',
  formation: {},
  slot: {},
  network: DEFAULT_NETWORK_FILTERS,
  networkPlayer: {},
  lineupMode: 'pitch',
  networkMode: 'pitch',
  shotSide: 'for',
  shotFilters: DEFAULT_SHOT_FILTERS,
  squadSort: { key: 'Minutes played', dir: 'desc' },
  scroll: {},
};

/** Ouvre l'Analyse d'équipe sur une équipe (onglet conservé) */
export function openTeamAnalysis(teamKey: string): void {
  if (teamKey !== teamMemory.team) teamMemory.scroll = {};
  teamMemory.team = teamKey;
}
