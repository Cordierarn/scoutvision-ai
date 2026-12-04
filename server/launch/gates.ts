/**
 * Tessera - registre des portes de lancement (phase 5E) : validation et verdict
 *
 * Le registre lisible par machine (docs/launch/launch-gates.json) décrit chaque condition d'un lancement commercial
 * France + UE ; sa version lisible est docs/launch/PHASE_5E_LAUNCH_GATES.md. Ce module :
 * - valide le registre (catégories, états, responsables, preuves présentes dans le dépôt, dépendances) ;
 * - refuse un PASS juridique, fiscal, de marque ou de droits de données sans approbation documentée ;
 * - vérifie l'identité légale publiable (variables du serveur, jamais écrites dans le dépôt) ;
 * - rend un verdict unique. Aucun de ces contrôles ne lance quoi que ce soit : ils disent ce qui manque.
 */

export const GATE_CATEGORIES = ['TECHNICAL', 'LEGAL', 'DATA_RIGHTS', 'TRADEMARK', 'TAX', 'PRICING', 'EMAIL_DNS', 'STRIPE_LIVE', 'SEO_INDEXING', 'OPERATIONS'] as const;
export type GateCategory = typeof GATE_CATEGORIES[number];
export const GATE_STATES = ['PASS', 'BLOCKED', 'MANUAL_GATE', 'NOT_APPLICABLE'] as const;
export type GateState = typeof GATE_STATES[number];

/** Catégories dont un PASS exige une approbation écrite (professionnel, contrat, décision du propriétaire) */
export const APPROVAL_CATEGORIES: readonly GateCategory[] = ['LEGAL', 'DATA_RIGHTS', 'TRADEMARK', 'TAX', 'PRICING', 'STRIPE_LIVE'];

export interface GateApproval {
  /** Qui a validé, ou l'acte qui établit le droit (rôle, cabinet, licence publiée ; jamais une adresse personnelle) */
  by: string;
  /** Date ISO de la validation */
  date: string;
  /** Référence du document conservé hors du dépôt (contrat, avis, procès-verbal) */
  reference: string;
}

export interface Gate {
  id: string;
  category: GateCategory;
  title: string;
  state: GateState;
  /** Responsable de la levée (rôle) */
  owner: string;
  /** Preuves : chemins du dépôt (vérifiés) ou références externes préfixées `external:` */
  evidence: string[];
  /** Ce qu'il reste à faire pour passer à PASS */
  next?: string;
  /** Portes qui doivent être PASS (ou sans objet) avant celle-ci */
  requires?: string[];
  /** Fonction restreinte : la porte bloque l'ouverture de cette fonction, pas le lancement du reste */
  scope?: 'feature';
  approval?: GateApproval;
}

export interface GateManifest {
  version: number;
  updated: string;
  /** GO explicite du propriétaire pour lancer ; absent : pas de lancement */
  launchApproval?: GateApproval | null;
  gates: Gate[];
}

const ID = /^[A-Z][A-Z0-9]*(-[A-Z0-9]+)+$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const done = (s: GateState) => s === 'PASS' || s === 'NOT_APPLICABLE';

const validApproval = (a: unknown): a is GateApproval => {
  if (!a || typeof a !== 'object') return false;
  const { by, date, reference } = a as Record<string, unknown>;
  return typeof by === 'string' && by.trim().length > 1 && typeof date === 'string' && ISO_DATE.test(date) && typeof reference === 'string' && reference.trim().length > 2;
};

/** Erreurs du registre ; vide : registre cohérent */
export function validateManifest(m: GateManifest, fileExists: (repoPath: string) => boolean): string[] {
  const errors: string[] = [];
  if (!m || !Array.isArray(m.gates)) return ['registre illisible : liste « gates » attendue'];
  if (!ISO_DATE.test(String(m.updated))) errors.push('date de mise à jour invalide (AAAA-MM-JJ attendu)');
  if (m.launchApproval != null && !validApproval(m.launchApproval)) errors.push('GO de lancement mal formé (by, date, reference)');
  const byId = new Map<string, Gate>();
  for (const g of m.gates) {
    const where = `porte ${g.id ?? '?'}`;
    if (!ID.test(String(g.id))) errors.push(`${where} : identifiant invalide`);
    if (byId.has(g.id)) errors.push(`${where} : identifiant en double`);
    byId.set(g.id, g);
    if (!GATE_CATEGORIES.includes(g.category)) errors.push(`${where} : catégorie inconnue ${g.category}`);
    if (!GATE_STATES.includes(g.state)) errors.push(`${where} : état inconnu ${g.state}`);
    if (!g.title?.trim()) errors.push(`${where} : titre manquant`);
    if (!g.owner?.trim()) errors.push(`${where} : responsable manquant`);
    if (!Array.isArray(g.evidence)) { errors.push(`${where} : preuves manquantes`); continue; }
    for (const e of g.evidence) {
      if (e.startsWith('external:')) continue;
      if (!fileExists(e.split('#')[0])) errors.push(`${where} : preuve introuvable dans le dépôt (${e})`);
    }
    if (g.state === 'PASS' && g.evidence.length === 0) errors.push(`${where} : PASS sans preuve`);
    if (g.state === 'PASS' && APPROVAL_CATEGORIES.includes(g.category) && !validApproval(g.approval)) {
      errors.push(`${where} : PASS ${g.category} sans approbation documentée (by, date, reference)`);
    }
    if (g.state !== 'PASS' && g.state !== 'NOT_APPLICABLE' && !g.next?.trim()) errors.push(`${where} : étape suivante manquante`);
  }
  for (const g of m.gates) {
    for (const r of g.requires ?? []) {
      const dep = byId.get(r);
      if (!dep) errors.push(`porte ${g.id} : dépendance inconnue ${r}`);
      else if (g.state === 'PASS' && !done(dep.state)) errors.push(`porte ${g.id} : PASS alors que ${r} est ${dep.state}`);
    }
  }
  return errors;
}

// ============================================
// IDENTITÉ LÉGALE (variables du serveur)
// ============================================

/** Éléments exigés avant toute ouverture commerciale ; valeurs lues dans l'environnement, jamais dans le dépôt */
export const LEGAL_IDENTITY_FIELDS: ReadonlyArray<{ env: string; label: string }> = [
  { env: 'TESSERA_LEGAL_ENTITY', label: 'identité légale de l\'éditeur (nom ou raison sociale, forme juridique)' },
  { env: 'TESSERA_LEGAL_REGISTRATION', label: 'immatriculation (SIREN ou RCS) et numéro de TVA le cas échéant' },
  { env: 'TESSERA_LEGAL_ADDRESS', label: 'adresse de l\'éditeur' },
  { env: 'TESSERA_LEGAL_PUBLICATION_DIRECTOR', label: 'directeur ou directrice de la publication' },
  { env: 'TESSERA_CONTACT_EMAIL', label: 'adresse de contact publiée' },
  { env: 'TESSERA_LEGAL_HOSTING', label: 'hébergeur (nom, adresse, téléphone)' },
  { env: 'TESSERA_LEGAL_MEDIATOR', label: 'médiateur de la consommation (offre aux particuliers)' },
  { env: 'TESSERA_LEGAL_REVIEW', label: 'référence de la validation professionnelle des textes juridiques' },
];

const EMAIL = /^[^\s@<>"']{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
const PLACEHOLDER = /^(à compléter|a completer|todo|tbd|xxx+|placeholder|exemple|n\/?a|-)$/i;

/** Éléments manquants ou visiblement fictifs ; vide : identité complète (sa justesse reste à valider) */
export function legalIdentityProblems(env: Record<string, string | undefined>): string[] {
  const problems: string[] = [];
  for (const f of LEGAL_IDENTITY_FIELDS) {
    const v = (env[f.env] ?? '').trim();
    if (v.length < 3 || PLACEHOLDER.test(v)) problems.push(`${f.env} manquante : ${f.label}`);
    else if (f.env === 'TESSERA_CONTACT_EMAIL' && !EMAIL.test(v)) problems.push(`${f.env} mal formée : ${f.label}`);
  }
  return problems;
}

// ============================================
// VERDICT
// ============================================

export const VERDICTS = ['TECHNICALLY READY', 'READY WITH MANUAL GATES', 'BLOCKED'] as const;
export type Verdict = typeof VERDICTS[number];

export interface Readiness {
  verdict: Verdict;
  /** Lancement possible : toutes les portes levées, identité complète, GO du propriétaire */
  launchable: boolean;
  counts: Record<GateState, number>;
  blockingTechnical: string[];
  open: Gate[];
  legalProblems: string[];
  manifestErrors: string[];
}

/**
 * BLOCKED : registre incohérent, ou porte technique bloquée (défaut à corriger avant tout lancement).
 * TECHNICALLY READY : toutes les portes levées (PASS ou sans objet), identité légale complète et GO du propriétaire.
 * READY WITH MANUAL GATES : tout le reste (le technique tient ; il reste des décisions et actions humaines).
 */
export function assessReadiness(m: GateManifest, env: Record<string, string | undefined>, fileExists: (p: string) => boolean): Readiness {
  const manifestErrors = validateManifest(m, fileExists);
  const gates = Array.isArray(m?.gates) ? m.gates : [];
  const counts = Object.fromEntries(GATE_STATES.map(s => [s, gates.filter(g => g.state === s).length])) as Record<GateState, number>;
  const blockingTechnical = gates.filter(g => g.category === 'TECHNICAL' && g.state === 'BLOCKED').map(g => g.id);
  const open = gates.filter(g => !done(g.state));
  const legalProblems = legalIdentityProblems(env);
  const launchable = manifestErrors.length === 0 && open.length === 0 && legalProblems.length === 0 && validApproval(m.launchApproval);
  const verdict: Verdict = manifestErrors.length > 0 || blockingTechnical.length > 0 ? 'BLOCKED' : launchable ? 'TECHNICALLY READY' : 'READY WITH MANUAL GATES';
  return { verdict, launchable, counts, blockingTechnical, open, legalProblems, manifestErrors };
}
