import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { BuiltPdf, PdfFonts, buildReportPdf, pdfFileName, pdfText } from './scoutReportPdf';
import { MIN_FONT, THEME, tierColor } from './scoutReportPdfKit';
import { decodePdfFonts } from './scoutReportPdfFonts';
import { woffToSfnt } from './woff';
import { CHART_VALUES } from '../theme/tokens.generated';
import { buildSnapshot, playerRef } from './scoutReportSnapshot';
import { ScoutReportRecord } from '../types/scoutReport';
import { GOALKEEPER, STRIKER } from './scoutReportFixtures';

const NOW = new Date('2026-10-29T12:00:00.000Z');
/** Texte écrit sur les pages (journal du canevas : ce qui est imprimé, quelle que soit la police) */
const pdfPageTexts = (built: BuiltPdf): string[] => built.texts;
const FONT_DIR = join(__dirname, '../styles/fonts/pdf');
const fontFile = (name: string) => new Uint8Array(readFileSync(join(FONT_DIR, name)));

// Synthèse longue (fixture) : 5 sections, ~600 mots, pour vérifier que rien n'est tronqué
const LONG_SUMMARY = (() => {
  const para = (n: number) => Array.from({ length: n }, (_, i) => `- Point ${i + 1} : phrase de test suffisamment longue pour occuper une ligne entière du PDF et forcer la pagination du rapport.`).join('\n');
  return ['### 1. Contexte et profil', para(8), '### 2. Analyse de la performance', para(14), '### 3. Forces et limites statistiques', para(12),
    '### 4. Projection et contexte', para(10), '### 5. Priorités d\'observation', '- Vérifier en vidéo la qualité des occasions.', '- DERNIÈRE PRIORITÉ : observer en live les duels aériens.'].join('\n');
})();
const OLD_SUMMARY = '### 1. Contexte\n- ANCIENNE VERSION UNIQUEMENT EN ANNEXE';

function record(over: Partial<ScoutReportRecord> = {}): ScoutReportRecord {
  return {
    id: 'r1', schemaVersion: 2, player: playerRef(STRIKER), createdAt: '2026-10-28T10:00:00.000Z', updatedAt: '2026-10-29T10:00:00.000Z', status: 'to_observe',
    role: 'Renard des surfaces', tags: ['prêt'], dataSnapshot: buildSnapshot(STRIKER, { dataIndex: { generatedAt: '2026-10-20T00:00:00.000Z' } as never, shotStats: { total: 20, goals: 6, xG: 5.1, xGDiff: 0.9, onTarget: 9, blocked: 2, conversion: 30, avgXG: 0.26 } }),
    generatedSummaries: [], observations: [], ...over,
  };
}
const full = () => record({
  generatedSummaries: [
    { id: 's1', model: 'gemini-fixture-1', promptVersion: 'scout-report-v2', generatedAt: '2026-10-28T10:00:00.000Z', content: OLD_SUMMARY },
    { id: 's2', model: 'gemini-fixture-2', promptVersion: 'scout-report-v2', generatedAt: '2026-10-29T10:00:00.000Z', content: LONG_SUMMARY },
  ],
  observations: [
    { id: 'o1', date: '2026-10-27', type: 'live', text: 'Observation humaine au stade.', strengths: 'Appels', toReview: 'Replacement', conclusion: 'À suivre', createdAt: '2026-10-27T22:00:00.000Z' },
    { id: 'o2', date: '2026-10-29', type: 'video', text: 'Deuxième observation (vidéo).', createdAt: '2026-10-29T10:00:00.000Z' },
  ],
});

describe('pdfText / pdfFileName', () => {
  it('garde Latin-1 et la ponctuation WinAnsi, translittère le reste, ne produit jamais un nom vide', () => {
    expect(pdfText('Lefèvre — « élite » → 2 ≥ 1 Łukasz Đorđe • …')).toBe('Lefèvre — « élite » -> 2 >= 1 Lukasz Dorde • …');
    expect(pdfText((1692).toLocaleString('fr-FR') + ' min')).toBe('1 692 min');   // espace fine insécable → espace
    expect(pdfFileName(record({ player: { ...playerRef(STRIKER), name: 'Zoé Lefèvre' } }), NOW)).toBe('Tessera_Zoe-Lefevre_2026-27_2026-10-29.pdf');
    expect(pdfFileName(record({ player: { ...playerRef(STRIKER), name: 'Đorđe Đurić-Ñ' } }), NOW)).toBe('Tessera_Dorde-Duric-N_2026-27_2026-10-29.pdf');
    expect(pdfFileName(record({ player: { ...playerRef(STRIKER), name: '!!!', season: '' } }), NOW)).toBe('Tessera_joueur_saison_2026-10-29.pdf');
  });
});

describe('buildReportPdf : couverture puis quatre pages', () => {
  it('phase 5F : la note de méthode cite les sources (PitchAPI, titulaires des photos et logos, calculs Tessera)', () => {
    const all = pdfPageTexts(buildReportPdf(full(), { now: NOW })).join(' ').replace(/\s+/g, ' ');
    expect(all).toContain('statistiques, matchs, photos et logos fournis par PitchAPI');
    expect(all).toContain('restent la propriété de leurs titulaires');
    expect(all).toContain('calculés par Tessera');
  });

  it('page 1 = couverture ; page 2 = identité, rôles, synthèse du profil ; pages 3 à 5 = impact, métriques, scouting ; pied de page numéroté sur les pages de contenu', () => {
    const built = buildReportPdf(full(), { now: NOW });
    const { doc, pages, audit } = built;
    const texts = pdfPageTexts(built);
    expect(pages).toBeGreaterThanOrEqual(5);
    // Couverture : nature du document, joueur, contexte, repères du dossier, signature ; aucun chiffre de performance
    expect(texts[0]).toContain('Rapport de scouting');
    expect(texts[0]).toContain('Attaquant Fixture');
    expect(texts[0]).toContain('Club Fixture  ·  FIX-L1  ·  saison 26-27');
    expect(texts[0]).toContain('Rôle analysé');
    expect(texts[0]).toContain('Renard des surfaces');
    expect(texts[0]).toContain('À observer');
    expect(texts[0]).toContain('20/10/2026');
    expect(texts[0]).toContain('Evidence, assembled.');
    expect(texts[0]).toContain('aucun score n\'est un verdict');
    expect(texts[0]).not.toMatch(/\bP\d{1,3}\b|Page \d/);
    expect(texts[1]).toContain('Attaquant Fixture');
    expect(texts[1]).toContain('RÔLES TESSERA');
    expect(texts[1]).toContain('Renard des surfaces');
    expect(texts[1]).toContain('et non percentile.');
    expect(texts[1]).toContain('Synthèse du profil statistique');
    expect(texts[1]).toContain('Valeur de marché Transfermarkt');
    expect(texts[1]).toContain('Estimation statistique Tessera');
    expect(texts[1]).not.toMatch(/prix estimé/i);
    expect(texts[2]).toContain('IMPACT ET DÉVELOPPEMENT');
    expect(texts[2]).toContain('Projection statistique Tessera');
    expect(texts[2]).toContain('Contexte d\'équipe');
    expect(texts[3]).toContain('TIRS ET MÉTRIQUES');
    expect(texts[3]).toContain('Tirs de la saison');
    expect(texts[4]).toContain('SCOUTING');
    expect(texts[4]).toContain('A · Synthèse Tessera');
    expect(texts[4]).toContain('gemini-fixture-2');
    texts.slice(1).forEach((t, i) => { expect(t).toContain(`Page ${i + 2} / ${pages}`); expect(t).toContain('Tessera · Rapport de scouting'); expect(t).toContain('Attaquant Fixture'); });
    expect(texts.join('\n')).not.toMatch(/ScoutVision/);
    expect(audit.minFont).toBeGreaterThanOrEqual(MIN_FONT);
    expect(audit.outOfBounds).toEqual([]);
    expect(audit.emptySections).toEqual([]);
    expect(audit.fonts).toBe('standard');
    expect(doc.output('arraybuffer').byteLength).toBeLessThan(500_000);
    // Le texte est bien écrit dans le flux du document (polices standard : texte lisible tel quel)
    const stream = (doc as unknown as { internal: { pages: string[][] } }).internal.pages.slice(1).map(p => p.join('\n'));
    expect(stream[0]).toContain('Evidence, assembled.');
    expect(stream[1]).toContain('Attaquant Fixture');
  });

  it('métadonnées du document : titre, sujet, auteur, langue', () => {
    const { doc } = buildReportPdf(full(), { now: NOW });
    const pdf = Buffer.from(doc.output('arraybuffer')).toString('latin1');
    // Titre et sujet hors ASCII : écrits en UTF-16 dans le dictionnaire d'information
    const utf16 = (key: string) => { const m = new RegExp(`/${key} \\(þÿ((?:[^)\\\\]|\\\\.)*)\\)`).exec(pdf); return m ? m[1].replace(/\\(.)/g, '$1').replace(/\0/g, '') : undefined; };
    expect(utf16('Title')).toContain('Rapport de scouting');
    expect(utf16('Title')).toContain('Attaquant Fixture');
    expect(pdf).toMatch(/\/Subject \(/);
    expect(pdf).toContain('/Author (Tessera)');
    expect(pdf).toContain('/Creator (Tessera)');
    expect(pdf).toContain('/Lang (fr-FR)');
  });

  it('rapport long : complet jusqu\'aux priorités, observations labellisées, dernière synthèse seulement en mode synthèse', () => {
    const t0 = performance.now();
    const built = buildReportPdf(full(), { now: NOW });
    const { summary } = built;
    expect(performance.now() - t0).toBeLessThan(1000);
    const all = pdfPageTexts(built).join('\n');
    expect(summary?.id).toBe('s2');
    expect(all).toContain('Point 14 : phrase de test');
    expect(all).toContain('DERNIÈRE PRIORITÉ');
    expect(all).toContain('B · Priorités d\'observation');
    expect(all).toContain('OBSERVATION DU SCOUT');
    expect(all).toContain('C · Observations du scout');
    expect(all).toContain('Observation humaine au stade.');
    expect(all).toContain('D · Conclusion du scout');
    expect(all).not.toContain('ANCIENNE VERSION UNIQUEMENT EN ANNEXE');
    expect(all).toContain('MÉTHODOLOGIE ET SOURCES');
  });

  it('mode complet : annexe avec l\'historique des synthèses et toutes les métriques', () => {
    const synth = buildReportPdf(full(), { now: NOW });
    const complet = buildReportPdf(full(), { now: NOW, mode: 'complet' });
    const all = pdfPageTexts(complet).join('\n');
    expect(all).toContain('ANCIENNE VERSION UNIQUEMENT EN ANNEXE');
    expect(all).toContain('HISTORIQUE DES SYNTHÈSES');
    expect(all).toContain('Toutes les métriques, par famille');
    expect(complet.pages).toBeGreaterThanOrEqual(synth.pages);
    expect(complet.audit.outOfBounds).toEqual([]);
    expect(buildReportPdf(full(), { now: NOW, summaryId: 's1' }).summary?.id).toBe('s1');
  });
});

describe('buildReportPdf : cas limites', () => {
  it('sans synthèse, sans observation, sans tirs, sans valeur ni contrat : exportable, aucune section vide', () => {
    const r = record({ status: 'draft', tags: [] });
    r.dataSnapshot = { ...r.dataSnapshot, facts: { ...r.dataSnapshot.facts, shots: null, contractUntil: null, values: { marketValueTransfermarkt: null, estimatedValueScoutVision: null, estimatedValueTypicalError: null } } };
    const built = buildReportPdf(r, { now: NOW });
    const { pages, audit } = built;
    const all = pdfPageTexts(built).join('\n');
    expect(pages).toBe(5);
    expect(all).toContain('Aucune synthèse Tessera dans ce dossier');
    expect(all).toContain('Aucune observation saisie');
    expect(all).not.toContain('Tirs de la saison');
    expect(all).not.toContain('B · Priorités');
    expect(all).not.toContain('D · Conclusion');
    expect(all).toContain('Non disponible');
    expect(all).toContain('Non renseigné');
    expect(audit.emptySections).toEqual([]);
    expect(audit.outOfBounds).toEqual([]);
  });

  it('gardien : KPI gardien, famille « Gardien », pas de bloc de tirs', () => {
    const snap = buildSnapshot(GOALKEEPER, { dataIndex: { generatedAt: '2026-10-20T00:00:00.000Z' } as never });
    const r = record({ player: playerRef(GOALKEEPER), role: snap.bestRoles[0]?.role, dataSnapshot: snap });
    const built = buildReportPdf(r, { now: NOW });
    const { audit } = built;
    const all = pdfPageTexts(built).join('\n');
    expect(all).toContain('Gardien Fixture');
    expect(all).toContain('ARRÊTS');
    expect(all).toContain('GARDIEN');
    expect(all).not.toContain('Tirs de la saison');
    expect(all).not.toContain('BUTS · XG');
    expect(audit.outOfBounds).toEqual([]);
  });

  it('nom très long et caractères hors Latin-1 : rien hors des marges, texte translittéré', () => {
    const name = 'Đorđe Łukasz Petrović-Konstantinopoulos Çağlar Søren Müller-Østergaard';
    const r = record({ player: { ...playerRef(STRIKER), name } });
    const built = buildReportPdf(r, { now: NOW });
    const { audit } = built;
    expect(pdfPageTexts(built)[0]).toContain('Dorde Lukasz');
    expect(pdfPageTexts(built)[1]).toContain('Dorde Lukasz');
    expect(audit.outOfBounds).toEqual([]);
    expect(audit.minFont).toBeGreaterThanOrEqual(MIN_FONT);
  });

  it('saison historique sans données marché ni projection : page 1 complète, projection indisponible signalée', () => {
    const r = record({ player: { ...playerRef(STRIKER), season: '2024-25', seasonLabel: '24-25' } });
    r.dataSnapshot = { ...r.dataSnapshot, projection: [], indicators: {}, facts: { ...r.dataSnapshot.facts, values: { marketValueTransfermarkt: null, estimatedValueScoutVision: null, estimatedValueTypicalError: null } } };
    const built = buildReportPdf(r, { now: NOW });
    const { audit } = built;
    const all = pdfPageTexts(built).join('\n');
    expect(all).toContain('Projection statistique Tessera indisponible');
    expect(all).toContain('Aucun indicateur de modèle disponible');
    expect(all).toContain('24-25');
    expect(audit.emptySections).toEqual([]);
  });
});

describe('évaluation en aveugle et grille dans le PDF', () => {
  const grid = { role: 'Renard des surfaces', overall: 3 as const, criteria: [
    { key: 'npxG per 90', label: 'npxG par 90', kind: 'role_metric' as const, rating: 2 as const },
    { key: 'communication', label: 'Communication', kind: 'unmeasured' as const, rating: 4 as const, note: 'guide la ligne' },
  ] };
  it('dossier en aveugle non révélé : fiche d\'observation sans percentile, indice, valeur ni synthèse, grille vierge du rôle', () => {
    const r = full();
    r.evaluation = { blind: true };
    const built = buildReportPdf(r, { now: NOW, mode: 'complet' });
    const { pages, audit } = built;
    const all = pdfPageTexts(built).join('\n');
    expect(all).toContain('FICHE D\'OBSERVATION EN AVEUGLE');
    expect(all).toContain('Renard des surfaces');
    expect(all).toContain('Comportement à la perte');
    expect(all).not.toMatch(/\bP\d{1,3}\b/);                  // aucun percentile
    expect(all).not.toContain('Point 14 : phrase de test');  // synthèse absente
    expect(all).not.toContain('IMPACT ET DÉVELOPPEMENT');
    expect(all).not.toContain('Valeur de marché Transfermarkt');
    expect(all).toContain('Observation humaine au stade.');  // observations déjà saisies
    expect(pages).toBeLessThanOrEqual(4);   // couverture comprise
    expect(audit.outOfBounds).toEqual([]);
  });
  it('dossier révélé : la grille et l\'écart data / observation sont imprimés avec l\'observation', () => {
    const r = full();
    r.evaluation = { blind: true, revealedAt: '2026-10-29T12:00:00.000Z' };
    r.observations = [{ ...r.observations[0], grid }];
    const all = pdfPageTexts(buildReportPdf(r, { now: NOW })).join('\n');
    expect(all).toContain('note globale du scout 3/5');
    expect(all).toContain('npxG par 90 : scout 2/5 · donnée 5/5 (P91) · écart -3');
    expect(all).toContain('Communication (non mesuré) : 4/5 (guide la ligne)');
    expect(all).toContain('données révélées le 29/10/2026');
    expect(all).toContain('IMPACT ET DÉVELOPPEMENT');
  });
});

describe('thème papier et polices de marque', () => {
  let fonts: PdfFonts;
  beforeAll(async () => {
    fonts = await decodePdfFonts({ sans: fontFile('IBMPlexSans-Regular.woff'), sansBold: fontFile('IBMPlexSans-SemiBold.woff'), serif: fontFile('Newsreader-Medium.woff') });
  });

  it('WOFF → sfnt : police TrueType restituée table pour table ; un fichier qui n\'est pas un WOFF est refusé', async () => {
    const sfnt = await woffToSfnt(fontFile('IBMPlexSans-Regular.woff'));
    const view = new DataView(sfnt.buffer);
    expect(view.getUint32(0)).toBe(0x00010000);                       // contours TrueType
    const count = view.getUint16(4);
    const tags = Array.from({ length: count }, (_, i) => String.fromCharCode(...sfnt.subarray(12 + i * 16, 16 + i * 16)));
    for (const tag of ['cmap', 'glyf', 'head', 'hhea', 'hmtx', 'loca', 'maxp', 'name', 'post']) expect(tags, tag).toContain(tag);
    expect(sfnt.byteLength).toBeGreaterThan(fontFile('IBMPlexSans-Regular.woff').byteLength);
    await expect(woffToSfnt(new Uint8Array(64))).rejects.toThrow('Fichier WOFF attendu');
  });

  it('polices incorporées : noms conservés tels quels (Unicode), rien hors des marges, document léger', () => {
    const name = 'Đorđe Łukasz Petrović-Konstantinopoulos Çağlar Søren Müller-Østergaard';
    const r = full();
    r.player = { ...r.player, name };
    const built = buildReportPdf(r, { now: NOW, fonts });
    const texts = pdfPageTexts(built);
    expect(built.audit.fonts).toBe('brand');
    expect(texts[0].replace(/\n/g, ' ')).toContain('Đorđe Łukasz Petrović-Konstantinopoulos');   // couverture, sur deux lignes au besoin
    expect(texts[1]).toContain('Đorđe Łukasz');
    expect(texts.join('\n')).not.toContain('Dorde Lukasz');
    expect(texts.join('\n')).toContain('Polices incorporées : IBM Plex Sans et Newsreader');
    expect(built.audit.outOfBounds).toEqual([]);
    expect(built.audit.emptySections).toEqual([]);
    expect(built.audit.minFont).toBeGreaterThanOrEqual(MIN_FONT);
    const pdf = Buffer.from(built.doc.output('arraybuffer')).toString('latin1');
    expect(pdf).toContain('/BaseFont /IBMPlexSans');
    expect(pdf).toContain('/BaseFont /Newsreader');
    expect(pdf).toContain('/Identity-H');
    expect((pdf.match(/\/FontFile2/g) ?? []).length).toBe(3);
    expect(pdf.length).toBeLessThan(200_000);    // sous-ensembles des glyphes utilisés, pas les polices entières (environ 500 Ko)
  });

  it('mêmes valeurs imprimées avec les polices de marque et avec les polices standard (seule la translittération diffère)', () => {
    const brand = pdfPageTexts(buildReportPdf(full(), { now: NOW, fonts })).join('\n');
    const standard = pdfPageTexts(buildReportPdf(full(), { now: NOW })).join('\n');
    // Polices standard : « → » s'écrit « -> », « − » s'écrit « - », l'espace fine devient une espace. La coupure des
    // lignes et le nombre de pages dépendent de la police : on compare les nombres imprimés, triés, sans le pied de page
    // ni la ligne de méthodologie qui nomme les polices.
    const numbers = (t: string) => (t.split('\n').filter(l => !/^Page \d+ \/ \d+$|Polices /.test(l)).join(' ').replace(/->/g, '→').replace(/[\u202f\u00a0]/g, ' ').replace(/−/g, '-')
      .match(/-?\d+(?:,\d+)?/g) ?? []).sort();
    expect(numbers(brand).length).toBeGreaterThan(150);
    expect(numbers(brand)).toEqual(numbers(standard));
    expect(brand).toContain('défensif −0,020');      // le signe moins typographique est conservé
    expect(standard).toContain('défensif -0,020');
  });

  it('caractère absent des polices de marque (arabe) : remplacé par « ? », le document reste exportable', () => {
    const r = record({ player: { ...playerRef(STRIKER), name: 'محمد Fixture' } });
    const built = buildReportPdf(r, { now: NOW, fonts });
    expect(pdfPageTexts(built)[1]).toContain('???? Fixture');
    expect(built.audit.outOfBounds).toEqual([]);
  });

  it('polices illisibles : repli sur les polices standard, jamais d\'échec de l\'export', () => {
    const built = buildReportPdf(full(), { now: NOW, fonts: { sans: 'pas une police', sansBold: 'pas une police', serif: 'pas une police' } });
    expect(built.audit.fonts).toBe('standard');
    expect(pdfPageTexts(built).join('\n')).toContain('Polices standard du PDF');
    expect(built.audit.outOfBounds).toEqual([]);
  });

  it('couleurs tirées du thème papier des jetons ; paliers de percentile aux bornes de présentation', () => {
    const hex = (c: readonly number[]) => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
    expect(hex(THEME.page)).toBe(CHART_VALUES.paper.canvas);
    expect(hex(THEME.ink)).toBe(CHART_VALUES.paper.textStrong);
    expect(hex(THEME.accent)).toBe(CHART_VALUES.paper.selection);
    expect([0, 10, 11, 30, 31, 69, 70, 89, 90, 100].map(p => hex(tierColor(p)))).toEqual(CHART_VALUES.paper.percentile.flatMap(c => [c, c]));
  });
});

describe('valeur de marché, contrat et estimation retenus (compte sans le droit)', () => {
  const WITHHELD = 'Valeur de marché, contrat et estimation : fonction indisponible pour le moment.';
  it('aucune valeur imprimée, même si le snapshot les contient ; l\'indisponibilité est expliquée', () => {
    const open = pdfPageTexts(buildReportPdf(full(), { now: NOW })).join('\n');
    expect(open).toContain('12 M€');
    expect(open).toContain('9,5 M€');
    const built = buildReportPdf(full(), { now: NOW, marketWithheld: WITHHELD });
    const all = pdfPageTexts(built).join('\n').replace(/\n/g, ' ');
    expect(all).not.toContain('12 M€');
    expect(all).not.toContain('9,5 M€');
    expect(all).not.toContain('Valeur de marché Transfermarkt');
    expect(all).not.toContain('VALEUR ET PERFORMANCE');
    expect(all).not.toContain('VALEUR MARCHÉ');
    expect(all).toContain('fonction indisponible pour le moment');
    expect(all).toContain('non imprimés dans ce document');
    expect(built.audit.outOfBounds).toEqual([]);
    expect(built.audit.emptySections).toEqual([]);
  });
});
