/**
 * Tessera - registre des droits des données et des ressources (phase 5F) : validation
 *
 * Le registre lisible par machine (docs/launch/data-rights.json) classe chaque champ, fichier, ressource et modèle :
 * source, licence, exposition par public et par canal, statut commercial et décision. Ce module vérifie qu'il est
 * cohérent avec ce que le serveur fait réellement :
 * - aucun statut CLEAR sans preuve (fichier du dépôt ou référence externe) ;
 * - chaque champ retenu par le serveur (FIELD_FEATURES) figure dans une fiche GATE de la même fonction, retenue pour
 *   les offres Free et Pro ;
 * - une fiche GATE dépend d'une fonction du catalogue soumise à un droit de données (`rights`) ;
 * - aucune donnée Transfermarkt n'est remise à un client sans porte juridique manuelle ;
 * - chaque colonne des fichiers remis est classée une fois et une seule.
 * Il ne lève aucune restriction et n'en pose aucune : il dit quand le registre et le code divergent.
 */

import { CUSTOMER_FEATURES, type CustomerFeatureId, type FeatureDefinition } from '../entitlements/plans';

export const RIGHT_STATUSES = ['CLEAR', 'CLEAR WITH CONDITIONS', 'RESTRICTED', 'UNCERTAIN', 'BLOCKED'] as const;
export type RightStatus = typeof RIGHT_STATUSES[number];
export const RIGHT_DECISIONS = ['KEEP', 'ATTRIBUTE', 'GATE', 'HIDE', 'REMOVE', 'RECOMPUTE', 'PROTOTYPE', 'MANUAL LEGAL GATE'] as const;
export type RightDecision = typeof RIGHT_DECISIONS[number];
export const EXPOSURE_CHANNELS = ['owner', 'free', 'pro', 'public', 'csv', 'pdf', 'ai'] as const;
export const EXPOSURE_VALUES = ['delivered', 'withheld', 'none'] as const;
export const RIGHT_SOURCES = ['pitchapi', 'tessera', 'transfermarkt', 'whoscored', 'wikidata', 'flagcdn', 'open-data', 'other'] as const;

export interface RightItem {
  id: string;
  element: string;
  kind: 'field' | 'dataset' | 'asset' | 'model' | 'ai';
  source: typeof RIGHT_SOURCES[number];
  /** Colonnes exactes des fichiers remis (joueurs, équipes, petits temps de jeu) */
  columns?: string[];
  /** Expressions régulières de colonnes ; une colonne exacte l'emporte sur un motif */
  columnPatterns?: string[];
  /** Exemples de chemins sous /data couverts par la fiche */
  datasets?: string[];
  /** Fiches dont la fiche décrit une partie des lignes (même colonnes, autre source) */
  overlaps?: string[];
  provenance: string;
  licence: string;
  /** Preuves d'un statut CLEAR : chemins du dépôt ou références `external:` */
  evidence?: string[];
  paths: string[];
  transformations: string;
  models: string[];
  exposure: Record<typeof EXPOSURE_CHANNELS[number], typeof EXPOSURE_VALUES[number]> & { note?: string };
  /** Fonction du catalogue qui retient la donnée (décision GATE) */
  feature?: CustomerFeatureId;
  status: RightStatus;
  decision: RightDecision[];
  justification: string;
  validation: string;
  /** Portes de lancement (docs/launch/launch-gates.json) */
  gates: string[];
}

export interface RightsRegistry {
  version: number;
  updated: string;
  items: RightItem[];
}

const ID = /^[a-z][a-z0-9]*(\.[a-z0-9-]+)+$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface RegistryContext {
  /** Champs retenus par le serveur et fonction qui les ouvre (server/entitlements/datasets.ts) */
  fieldFeatures: Readonly<Record<string, CustomerFeatureId>>;
  /** Identifiants des portes de lancement */
  gateIds: ReadonlySet<string>;
  fileExists: (repoPath: string) => boolean;
}

/** Erreurs du registre ; vide : registre cohérent avec le code */
export function validateRegistry(r: RightsRegistry, ctx: RegistryContext): string[] {
  const errors: string[] = [];
  if (!r || !Array.isArray(r.items)) return ['registre illisible : liste « items » attendue'];
  if (!ISO_DATE.test(String(r.updated))) errors.push('date de mise à jour invalide');
  const ids = new Set<string>();
  for (const item of r.items) {
    const where = `fiche ${item.id ?? '?'}`;
    if (!ID.test(String(item.id))) errors.push(`${where} : identifiant invalide`);
    if (ids.has(item.id)) errors.push(`${where} : identifiant en double`);
    ids.add(item.id);
    if (!RIGHT_SOURCES.includes(item.source)) errors.push(`${where} : source inconnue ${item.source}`);
    if (!RIGHT_STATUSES.includes(item.status)) errors.push(`${where} : statut inconnu ${item.status}`);
    if (!Array.isArray(item.decision) || item.decision.length === 0 || item.decision.some(d => !RIGHT_DECISIONS.includes(d))) errors.push(`${where} : décision invalide`);
    for (const k of ['element', 'provenance', 'licence', 'justification', 'validation'] as const) if (!String(item[k] ?? '').trim()) errors.push(`${where} : ${k} manquant`);
    for (const ch of EXPOSURE_CHANNELS) if (!EXPOSURE_VALUES.includes(item.exposure?.[ch])) errors.push(`${where} : exposition ${ch} invalide`);
    for (const g of item.gates ?? []) if (!ctx.gateIds.has(g)) errors.push(`${where} : porte inconnue ${g}`);
    for (const p of item.paths ?? []) if (!ctx.fileExists(p)) errors.push(`${where} : chemin introuvable ${p}`);
    for (const p of item.columnPatterns ?? []) { try { new RegExp(p); } catch { errors.push(`${where} : motif invalide ${p}`); } }
    // Jamais CLEAR sans preuve vérifiable
    if (item.status === 'CLEAR') {
      if (!item.evidence?.length) errors.push(`${where} : CLEAR sans preuve`);
      for (const e of item.evidence ?? []) if (!e.startsWith('external:') && !ctx.fileExists(e)) errors.push(`${where} : preuve introuvable ${e}`);
    }
    // Une donnée retenue l'est par une fonction du catalogue soumise à un droit de données
    if (item.decision?.includes('GATE')) {
      const def = item.feature ? (CUSTOMER_FEATURES[item.feature] as FeatureDefinition | undefined) : undefined;
      if (!def) errors.push(`${where} : GATE sans fonction du catalogue`);
      else if (!def.rights) errors.push(`${where} : GATE sur une fonction sans droit de données (${item.feature})`);
      if (item.exposure?.free === 'delivered' || item.exposure?.pro === 'delivered') errors.push(`${where} : GATE mais remis à une offre client`);
      for (const c of item.kind === 'field' ? item.columns ?? [] : []) {
        if (ctx.fieldFeatures[c] !== item.feature) errors.push(`${where} : colonne ${c} non retenue par le serveur (FIELD_FEATURES)`);
      }
    }
    // Transfermarkt : jamais CLEAR, jamais remis à un client sans porte juridique manuelle
    if (item.source === 'transfermarkt') {
      if (item.status === 'CLEAR' || item.status === 'CLEAR WITH CONDITIONS') errors.push(`${where} : donnée Transfermarkt déclarée libre`);
      const toCustomer = item.exposure?.free === 'delivered' || item.exposure?.pro === 'delivered';
      if (toCustomer && !item.decision?.includes('MANUAL LEGAL GATE')) errors.push(`${where} : donnée Transfermarkt remise sans porte juridique manuelle`);
      if (toCustomer && item.status !== 'UNCERTAIN') errors.push(`${where} : donnée Transfermarkt remise avec le statut ${item.status}`);
    }
  }
  for (const item of r.items) for (const o of item.overlaps ?? []) if (!ids.has(o)) errors.push(`fiche ${item.id} : recouvrement inconnu ${o}`);
  // Chaque champ retenu par le serveur est décrit par une fiche GATE de la même fonction
  for (const [field, feature] of Object.entries(ctx.fieldFeatures)) {
    const owner = r.items.find(i => i.columns?.includes(field));
    if (!owner) errors.push(`champ retenu ${field} absent du registre`);
    else if (!owner.decision.includes('GATE') || owner.feature !== feature) errors.push(`champ retenu ${field} : fiche ${owner.id} sans GATE ${feature}`);
  }
  return errors;
}

/** Fiches qui classent une colonne : la fiche qui la nomme, sinon celles dont un motif la reconnaît */
export function classifyColumn(r: RightsRegistry, column: string): string[] {
  const exact = r.items.filter(i => i.columns?.includes(column)).map(i => i.id);
  if (exact.length) return exact;
  return r.items.filter(i => (i.columnPatterns ?? []).some(p => new RegExp(p).test(column))).map(i => i.id);
}

/** Colonnes non classées ou classées plusieurs fois ; vide : chaque colonne a une fiche et une seule */
export function unclassifiedColumns(r: RightsRegistry, columns: Iterable<string>): string[] {
  return [...new Set(columns)].filter(c => classifyColumn(r, c).length !== 1).sort();
}
