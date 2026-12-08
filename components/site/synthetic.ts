/**
 * Tessera - données fictives des pages publiques (phase 5D-R)
 *
 * Tout ce qui est chiffré ici est inventé pour l'exemple et signalé comme tel à l'écran (« Profil fictif »,
 * « Données fictives ») : noms, compétition, minutes, percentiles, effectifs de l'entonnoir, liaisons de passes,
 * notes d'observation. Les libellés, eux, sont ceux de l'application (utils/labels.ts, utils/metricCategories.ts,
 * utils/rolePresets.json, Chasseur de pépites, Joueurs similaires, rapports de scouting), pour ne montrer que ce
 * que le produit mesure. Aucune donnée réelle, aucun nom de joueur ou de club réel, aucune capture de l'application.
 *
 * Élian Torvel, milieu central fictif de la « Division A », saison 2025-26. Le livre de marque et les
 * autres modèles de la marque (brand/guidelines/brand-book.html, brand/scripts/, brand/templates/presentation/ et
 * report/) emploient un autre nom fictif dont le nom de famille est porté par des joueurs réels : il n'est pas repris
 * sur les pages publiques. Nom absent des données de l'application (vérifié le 7 décembre 2026).
 */
import type { PlayerData } from '../../types';

/** Libellés des métriques d'exemple, identiques à utils/labels.ts (vérifié par components/site/marketing.test.tsx) */
export const EXAMPLE_LABELS = {
  'Progressive passes per 90': 'Passes progressives par 90',
  'Passes per 90': 'Passes par 90',
  'Accurate passes, %': 'Passes réussies, %',
  'Accurate long passes, %': 'Passes longues réussies, %',
  'Switches per 90': 'Changements d\'aile par 90',
  'xG buildup per 90': 'xG buildup par 90',
  'Pass share, %': 'Part des passes de l\'équipe, %',
  'Progressive runs per 90': 'Courses progressives par 90',
  'Key passes per 90': 'Passes clés par 90',
  'xA per 90': 'xA par 90',
  'PAdj Recoveries': 'Récupérations (ajustées à la possession)',
  'Ground duels won, %': 'Duels au sol gagnés, %',
  'Aerial duels won, %': 'Duels aériens gagnés, %',
} as const;

export type ExampleMetric = keyof typeof EXAMPLE_LABELS;

/** Percentiles fictifs ; null = donnée absente, affichée « N/D », jamais 0 */
const PERCENTILES: Record<ExampleMetric, number | null> = {
  'Progressive passes per 90': 91,
  'Passes per 90': 82,
  'Accurate passes, %': 74,
  'Accurate long passes, %': null,
  'Switches per 90': 57,
  'xG buildup per 90': 79,
  'Pass share, %': 71,
  'Progressive runs per 90': 84,
  'Key passes per 90': 77,
  'xA per 90': 66,
  'PAdj Recoveries': 72,
  'Ground duels won, %': 58,
  'Aerial duels won, %': null,
};

export const FICTIONAL_PROFILE = {
  name: 'Élian Torvel',
  position: 'CM',
  positionLabel: 'Milieu central',
  populationLabel: 'milieux centraux',
  competition: 'Division A',
  season: '2025-26',
  population: 184,
  minutes: 2140,
  /** 2 140 / 90, arrondi : la fiche écrit « environ N matchs complets » */
  fullMatches: 24,
  /** Rôle du Chasseur dont la définition réelle sert d'exemple (utils/rolePresets.json) */
  role: 'Regista',
  roleCategory: 'Milieu défensif',
  percentiles: PERCENTILES,
};

/** Ligne au format de l'application (`<métrique> pct`), pour les fonctions de mise en page du produit */
export function fictionalPlayer(): PlayerData {
  const row: Record<string, unknown> = { Player: FICTIONAL_PROFILE.name, Position: FICTIONAL_PROFILE.position };
  for (const [k, v] of Object.entries(PERCENTILES)) if (v !== null) row[`${k} pct`] = v;
  return row as unknown as PlayerData;
}

// ============================================
// SIGNAL → PREUVE
// ============================================

/** Une même mesure, de la donnée brute à la pièce du dossier (valeurs fictives et cohérentes entre elles) */
export const SIGNAL_EXAMPLE = {
  metric: 'Passes progressives',
  total: 196,
  /** 196 × 90 / 2 140 */
  per90: 8.2,
  percentile: 91,
  /** Part de signal de la valeur (minutes / (minutes + k)), modèle de fiabilité du pipeline */
  reliability: 88,
};

// ============================================
// DOSSIER D'ACCUEIL ET RÉCIT
// ============================================

/**
 * Observation du scout versée au dossier : dimension non mesurée et note de 1 à 5 de la grille d'observation
 * (utils/observationGrid.ts, UNMEASURED_DIMENSIONS et RATING_LABELS ; libellés vérifiés par marketing.test.tsx)
 */
export const SCOUT_OBSERVATION = { source: 'Vidéo', dimension: 'Orientation avant réception', rating: 4, ratingLabel: 'au-dessus' };

/**
 * Fiabilité de deux métriques du profil fictif, en part de signal (minutes / (minutes + k)) ; niveau selon les seuils
 * de utils/reliability.ts (vérifié par marketing.test.tsx). La première est celle de la chaîne du signal.
 */
export const RELIABILITY_EXAMPLE: { metric: ExampleMetric; share: number; level: 'fiable' | 'moyenne' | 'faible' }[] = [
  { metric: 'Progressive passes per 90', share: SIGNAL_EXAMPLE.reliability, level: 'fiable' },
  { metric: 'Switches per 90', share: 61, level: 'moyenne' },
];

/** Style de jeu observé de l'équipe fictive : clé d'un style du pipeline, libellé par utils/labels.ts (styleLabel) */
export const TEAM_STYLE_EXAMPLE = 'Patient build-up';

/**
 * Rapport de scouting : notes fictives du scout (1 à 5) sur deux critères du rôle et une dimension non mesurée ; le
 * percentile est lu dans le profil fictif, la bande est celle de utils/observationGrid.ts (RATING_BANDS,
 * ratingForPercentile ; vérifiée par marketing.test.tsx)
 */
export const REPORT_EXAMPLE: { criterion: ExampleMetric | 'Orientation avant réception'; rating: number; band: string | null }[] = [
  { criterion: 'Progressive passes per 90', rating: 4, band: '80-100' },
  { criterion: 'Passes per 90', rating: 3, band: '80-100' },
  { criterion: 'Orientation avant réception', rating: 4, band: null },
];

// ============================================
// CHASSEUR DE PÉPITES
// ============================================

/** Contraintes d'exemple (la définition du rôle, elle, est lue dans rolePresets.json) */
export const EXAMPLE_CONSTRAINTS = ['Âge : 23 ans au plus', 'Temps de jeu : 900 minutes au moins'];

/** Entonnoir du Chasseur : libellés de components/Prospects.tsx, effectifs fictifs, saison du profil fictif */
export const FUNNEL_EXAMPLE = {
  season: FICTIONAL_PROFILE.season,
  steps: [
    { label: 'joueurs', n: 1240 },
    { label: 'compatibles avec le poste', n: 312 },
    { label: 'après contraintes', n: 96 },
    { label: 'après profil', n: 71 },
    { label: 'répondent aux critères du rôle', n: 12 },
  ],
  insufficientData: 5,
};

// ============================================
// JOUEURS SIMILAIRES
// ============================================

/** « Pourquoi similaire ? » : composantes du poste milieu (utils/positionMetrics.ts, SIMILARITY_METRICS.MID) */
export const SIMILARITY_EXAMPLE = {
  candidate: 'Candidat B',
  /** 100 − écart moyen : écarts du tableau de comparaison (58 sur six métriques) et cinq autres entre 4 et 17 */
  score: 88,
  comparable: 11,
  components: 12,
  closest: [
    { label: 'Passes par 90', gap: 2 },
    { label: 'Passes progressives par 90', gap: 4 },
  ],
  furthest: [
    { label: 'Duels au sol gagnés, %', gap: 21 },
    { label: 'Récupérations (ajustées à la possession)', gap: 17 },
  ],
};

// ============================================
// SALLE DE COMPARAISON
// ============================================

export interface ComparisonCandidate { id: 'A' | 'B' | 'C'; name: string; shape: 'square' | 'circle' | 'triangle'; selected: boolean }

export const COMPARISON_CANDIDATES: ComparisonCandidate[] = [
  { id: 'A', name: 'Élian Torvel', shape: 'square', selected: true },
  { id: 'B', name: 'Candidat B', shape: 'circle', selected: false },
  { id: 'C', name: 'Candidat C', shape: 'triangle', selected: false },
];

/** Percentiles fictifs par candidat (même population : milieux centraux, même niveau, 2025-26) */
export const COMPARISON_ROWS: { metric: ExampleMetric; values: Record<'A' | 'B' | 'C', number | null> }[] = [
  { metric: 'Progressive passes per 90', values: { A: 91, B: 87, C: 62 } },
  { metric: 'Passes per 90', values: { A: 82, B: 84, C: 55 } },
  { metric: 'Key passes per 90', values: { A: 77, B: 69, C: 81 } },
  { metric: 'xG buildup per 90', values: { A: 79, B: 73, C: 48 } },
  { metric: 'PAdj Recoveries', values: { A: 72, B: 89, C: 64 } },
  { metric: 'Ground duels won, %', values: { A: 58, B: 79, C: null } },
];

// ============================================
// APERÇUS DE L'APPLICATION
// ============================================

/**
 * Base joueurs : quelques lignes fictives, comme l'écran les montre (valeur à deux décimales, sans percentile dans
 * une colonne de statistique ; filtre de poste unique). Élian Torvel : 196 × 90 / 2 140 = 8,24 (chaîne du signal).
 */
export const TABLE_EXAMPLE = [
  { name: 'Élian Torvel', position: 'Milieu central', minutes: 2140, value: 8.24 },
  { name: 'Candidat B', position: 'Milieu central', minutes: 1985, value: 7.71 },
  { name: 'Candidat D', position: 'Milieu central', minutes: 2610, value: 7.08 },
  { name: 'Candidat C', position: 'Milieu central', minutes: 1320, value: 5.63 },
  { name: 'Candidat E', position: 'Milieu central', minutes: 940, value: null },
];

/** Filtres actifs de l'aperçu de la Base joueurs (saison : celle du profil fictif) */
export const TABLE_EXAMPLE_FILTERS = { season: FICTIONAL_PROFILE.season, position: FICTIONAL_PROFILE.positionLabel, minMinutes: 900 };

/**
 * Réseau de passes d'une équipe fictive : postes moyens sur un terrain de 105 × 68 (attaque vers la droite),
 * liaisons les plus fréquentes, non orientées (passes dans les deux sens additionnées) et par match, comme l'onglet
 * Réseau de passes de l'Analyse d'équipe ; population : les matchs de l'équipe qui ont un réseau, sur une saison
 */
export const NETWORK_EXAMPLE = {
  season: FICTIONAL_PROFILE.season,
  matches: 17,
  nodes: [
    { n: 1, x: 6, y: 34 }, { n: 2, x: 30, y: 60 }, { n: 4, x: 24, y: 44 }, { n: 5, x: 24, y: 24 }, { n: 3, x: 31, y: 8 },
    { n: 6, x: 42, y: 35 }, { n: 8, x: 56, y: 47 }, { n: 10, x: 61, y: 24 }, { n: 7, x: 77, y: 58 }, { n: 11, x: 79, y: 11 },
    { n: 9, x: 88, y: 36 },
  ],
  links: [
    { from: 4, to: 6, passes: 6.2 }, { from: 6, to: 8, passes: 5.5 }, { from: 5, to: 6, passes: 5.0 },
    { from: 8, to: 7, passes: 3.8 }, { from: 6, to: 10, passes: 3.5 }, { from: 2, to: 8, passes: 3.1 },
    { from: 10, to: 11, passes: 2.7 }, { from: 10, to: 9, passes: 1.8 },
  ],
};

/** Liste de suivi : notes et étiquettes de l'utilisateur (fictives) */
export const WATCHLIST_EXAMPLE = [
  { name: 'Élian Torvel', tags: ['Priorité', 'Vidéo à faire'], note: 'Orientation avant réception à confirmer sur deux matchs.' },
  { name: 'Candidat B', tags: ['À comparer'], note: 'Plus de duels gagnés, moins de passes progressives.' },
  { name: 'Candidat C', tags: ['Petit échantillon'], note: 'Moins de 1 400 minutes : attendre la fin de saison.' },
];
