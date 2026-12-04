/**
 * Registre des portes de lancement (phase 5E) : cohérence, aucun PASS juridique sans approbation, verdict.
 * Le registre réel est lu tel quel : un changement d'état passe par ce test.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { APPROVAL_CATEGORIES, GATE_CATEGORIES, LEGAL_IDENTITY_FIELDS, assessReadiness, legalIdentityProblems, validateManifest, type Gate, type GateManifest } from './gates';
import { MANIFEST_PATH, runLaunchCheck } from './cli';

const ROOT = path.resolve(__dirname, '../..');
const exists = (p: string) => existsSync(path.join(ROOT, p));
const manifest = (): GateManifest => JSON.parse(readFileSync(path.join(ROOT, MANIFEST_PATH), 'utf8'));
const byId = (m: GateManifest, id: string) => m.gates.find(g => g.id === id)!;

/** Identité complète et fictive (aucune valeur réelle dans le dépôt) */
const FULL_IDENTITY = Object.fromEntries(LEGAL_IDENTITY_FIELDS.map(f => [f.env, f.env === 'TESSERA_CONTACT_EMAIL' ? 'contact@exemple.test' : `Valeur fictive pour ${f.env}`]));

describe('registre réel', () => {
  it('cohérent : catégories, états, responsables, preuves présentes, dépendances', () => {
    expect(validateManifest(manifest(), exists)).toEqual([]);
  });

  it('les dix catégories du brief sont toutes représentées', () => {
    const m = manifest();
    for (const c of GATE_CATEGORIES) expect(m.gates.some(g => g.category === c)).toBe(true);
  });

  it('aucun PASS juridique, fiscal, de marque, de droits, de prix ou Stripe live sans approbation documentée', () => {
    for (const g of manifest().gates.filter(x => x.state === 'PASS' && APPROVAL_CATEGORIES.includes(x.category))) {
      expect(g.approval, g.id).toBeTruthy();
    }
    // Aujourd'hui : aucun texte juridique validé, aucune décision fiscale, aucun prix
    for (const g of manifest().gates.filter(x => ['LEGAL', 'TAX', 'PRICING', 'TRADEMARK', 'STRIPE_LIVE'].includes(x.category))) {
      expect(g.state, g.id).not.toBe('PASS');
    }
  });

  it('Transfermarkt, valeurs et contrats, Recrutement, photos, logos et biographies : BLOCKED', () => {
    const m = manifest();
    for (const id of ['DR-TRANSFERMARKT', 'DR-MARKET-VALUES-CONTRACTS', 'DR-RECRUITMENT', 'DR-PLAYER-PHOTOS', 'DR-CLUB-LOGOS', 'DR-BIOGRAPHIES']) {
      expect(byId(m, id).state, id).toBe('BLOCKED');
    }
  });

  it('indexation, prix publié, Stripe live et GO : fermés tant que leurs prérequis ne sont pas levés', () => {
    const m = manifest();
    for (const id of ['SEO-INDEXING-OPEN', 'SEO-SEARCH-CONSOLE', 'PRICE-PUBLICATION', 'STRIPE-LIVE-CODE-PATH', 'STRIPE-LIVE-OBJECTS', 'OPS-LAUNCH-GO']) {
      expect(byId(m, id).state, id).not.toBe('PASS');
    }
    expect(m.launchApproval ?? null).toBeNull();
  });

  it('la page lisible reprend chaque porte avec le même état, et le même décompte', () => {
    const md = readFileSync(path.join(ROOT, 'docs/launch/PHASE_5E_LAUNCH_GATES.md'), 'utf8');
    const rows = new Map([...md.matchAll(/^\| `([A-Z0-9-]+)` \| \*\*([A-Z_]+)\*\* \|/gm)].map(r => [r[1], r[2]]));
    const m = manifest();
    expect(rows.size).toBe(m.gates.length);
    for (const g of m.gates) expect(rows.get(g.id), g.id).toBe(g.state);
    const counts = assessReadiness(m, {}, exists).counts;
    expect(md).toContain(`PASS ${counts.PASS}, MANUAL_GATE ${counts.MANUAL_GATE},\nBLOCKED ${counts.BLOCKED}, NOT_APPLICABLE ${counts.NOT_APPLICABLE} (total ${m.gates.length})`);
  });

  it('verdict actuel : READY WITH MANUAL GATES, lancement impossible sans identité légale ni GO', () => {
    const r = assessReadiness(manifest(), {}, exists);
    expect(r.verdict).toBe('READY WITH MANUAL GATES');
    expect(r.launchable).toBe(false);
    expect(r.blockingTechnical).toEqual([]);
  });
});

describe('validation', () => {
  const base = (gates: Gate[], extra: Partial<GateManifest> = {}): GateManifest => ({ version: 1, updated: '2026-12-04', gates, ...extra });
  const gate = (over: Partial<Gate> = {}): Gate => ({ id: 'TECH-X', category: 'TECHNICAL', title: 't', state: 'PASS', owner: 'o', evidence: ['package.json'], ...over });

  it('PASS juridique sans approbation refusé ; avec approbation complète accepté', () => {
    expect(validateManifest(base([gate({ id: 'LEGAL-X', category: 'LEGAL' })]), exists).join(' ')).toMatch(/sans approbation/);
    expect(validateManifest(base([gate({ id: 'LEGAL-X', category: 'LEGAL', approval: { by: 'Cabinet fictif', date: '2027-01-15', reference: 'AVIS-001' } })]), exists)).toEqual([]);
    expect(validateManifest(base([gate({ id: 'LEGAL-X', category: 'LEGAL', approval: { by: 'x', date: 'bientôt', reference: '' } })]), exists).join(' ')).toMatch(/sans approbation/);
  });

  it('preuve absente du dépôt, PASS sans preuve, état ou catégorie inconnus, doublon, étape suivante manquante', () => {
    const errors = validateManifest(base([
      gate({ evidence: ['docs/inexistant.md'] }),
      gate({ id: 'TECH-Y', evidence: [] }),
      gate({ id: 'TECH-Z', state: 'GREEN' as never }),
      gate({ id: 'TECH-Z', category: 'MARKETING' as never }),
      gate({ id: 'TECH-W', state: 'MANUAL_GATE' }),
    ]), exists).join(' | ');
    expect(errors).toMatch(/preuve introuvable/);
    expect(errors).toMatch(/PASS sans preuve/);
    expect(errors).toMatch(/état inconnu/);
    expect(errors).toMatch(/catégorie inconnue/);
    expect(errors).toMatch(/en double/);
    expect(errors).toMatch(/étape suivante manquante/);
  });

  it('une porte ne peut pas être PASS avant ses prérequis', () => {
    const errors = validateManifest(base([gate({ id: 'TECH-A', state: 'MANUAL_GATE', next: 'n' }), gate({ id: 'TECH-B', requires: ['TECH-A'] })]), exists);
    expect(errors.join(' ')).toMatch(/PASS alors que TECH-A est MANUAL_GATE/);
  });
});

describe('identité légale (variables du serveur)', () => {
  it('absente : chaque élément manquant est nommé (identité, adresse, contact, médiateur, validation)', () => {
    const problems = legalIdentityProblems({});
    expect(problems).toHaveLength(LEGAL_IDENTITY_FIELDS.length);
    for (const v of ['TESSERA_LEGAL_ENTITY', 'TESSERA_LEGAL_ADDRESS', 'TESSERA_CONTACT_EMAIL', 'TESSERA_LEGAL_MEDIATOR', 'TESSERA_LEGAL_REVIEW']) {
      expect(problems.join(' ')).toContain(v);
    }
  });

  it('valeurs de remplissage et adresse mal formée refusées ; identité complète acceptée', () => {
    expect(legalIdentityProblems({ ...FULL_IDENTITY, TESSERA_LEGAL_MEDIATOR: 'À compléter' })).toEqual([expect.stringContaining('TESSERA_LEGAL_MEDIATOR')]);
    expect(legalIdentityProblems({ ...FULL_IDENTITY, TESSERA_CONTACT_EMAIL: 'contact' })).toEqual([expect.stringContaining('mal formée')]);
    expect(legalIdentityProblems(FULL_IDENTITY)).toEqual([]);
  });
});

describe('verdict', () => {
  const approval = { by: 'Propriétaire', date: '2027-02-01', reference: 'GO-001' };
  const ok = (over: Partial<Gate> = {}): Gate => ({ id: 'TECH-A', category: 'TECHNICAL', title: 't', state: 'PASS', owner: 'o', evidence: ['package.json'], ...over });

  it('porte technique bloquée ou registre incohérent : BLOCKED', () => {
    expect(assessReadiness({ version: 1, updated: '2026-12-04', gates: [ok({ state: 'BLOCKED', next: 'corriger' })] }, FULL_IDENTITY, exists).verdict).toBe('BLOCKED');
    expect(assessReadiness({ version: 1, updated: 'hier', gates: [ok()] }, FULL_IDENTITY, exists).verdict).toBe('BLOCKED');
  });

  it('tout levé mais sans GO, ou sans identité : READY WITH MANUAL GATES ; tout levé avec GO et identité : TECHNICALLY READY', () => {
    const m = { version: 1, updated: '2026-12-04', gates: [ok()] };
    expect(assessReadiness(m, FULL_IDENTITY, exists).verdict).toBe('READY WITH MANUAL GATES');
    expect(assessReadiness({ ...m, launchApproval: approval }, {}, exists).verdict).toBe('READY WITH MANUAL GATES');
    const ready = assessReadiness({ ...m, launchApproval: approval }, FULL_IDENTITY, exists);
    expect(ready).toMatchObject({ verdict: 'TECHNICALLY READY', launchable: true });
  });
});

describe('commande check:launch', () => {
  it('aujourd\'hui : code 1, verdict affiché, aucune valeur de variable écrite', () => {
    const lines: string[] = [];
    const code = runLaunchCheck({ root: ROOT, env: { TESSERA_LEGAL_ENTITY: 'Société fictive secrète' }, json: false, print: l => lines.push(l) });
    expect(code).toBe(1);
    const out = lines.join('\n');
    expect(out).toMatch(/Verdict : READY WITH MANUAL GATES/);
    expect(out).toMatch(/TESSERA_LEGAL_MEDIATOR manquante/);
    expect(out).not.toContain('Société fictive secrète');
  });

  it('JSON et registre illisible (code 2)', () => {
    const lines: string[] = [];
    expect(runLaunchCheck({ root: ROOT, env: {}, json: true, print: l => lines.push(l) })).toBe(1);
    expect(JSON.parse(lines.join('\n')).verdict).toBe('READY WITH MANUAL GATES');
    expect(runLaunchCheck({ root: '/inexistant', env: {}, json: false, print: () => {} })).toBe(2);
  });
});
