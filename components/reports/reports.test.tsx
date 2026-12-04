/** Rapports de scouting : liste et dossier en rendu statique (fixtures synthétiques, jamais réelles) */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { ScoutReportRecord } from '../../types/scoutReport';
import { buildSnapshot, playerRef } from '../../utils/scoutReportSnapshot';
import { GOALKEEPER, STRIKER } from '../../utils/scoutReportFixtures';
import { parseEntitlements, setEntitlements } from '../../services/entitlements';
import { publicSummary, resolveEntitlements } from '../../server/entitlements/plans';
import { EMPTY_FILTERS, ReportList, filterRecords, statusCounts } from './ReportList';
import { ReportDossier, ReportDossierProps } from './ReportDossier';

const noop = () => {};
function record(over: Partial<ScoutReportRecord> = {}): ScoutReportRecord {
  return {
    id: 'r1', schemaVersion: 2, player: playerRef(STRIKER), createdAt: '2026-10-28T10:00:00.000Z', updatedAt: '2026-10-29T10:00:00.000Z', status: 'to_observe',
    role: 'Renard des surfaces', tags: ['prêt'], dataSnapshot: buildSnapshot(STRIKER, { dataIndex: { generatedAt: '2026-10-20T00:00:00.000Z' } as never }),
    generatedSummaries: [], observations: [], ...over,
  };
}
const SUMMARY = { id: 's1', model: 'modele-fixture', promptVersion: 'scout-report-v2', generatedAt: '2026-10-29T10:00:00.000Z', content: '### 1. Contexte\n- Point de synthèse fictif.\n### 5. Priorités d\'observation\n- Vérifier en vidéo les appels en profondeur.' };
const OBSERVATION = { id: 'o1', date: '2026-10-27', type: 'live' as const, text: 'Observation humaine au stade.', createdAt: '2026-10-27T22:00:00.000Z' };
const dossier = (over: Partial<ReportDossierProps> = {}) => renderToStaticMarkup(
  <ReportDossier record={record({ generatedSummaries: [SUMMARY], observations: [OBSERVATION] })} curves={null} dataIndex={null}
    onStatus={noop} onTags={noop} onRole={noop} onAddObservation={noop} onUpdateObservation={noop} onRemoveObservation={noop} onBlind={noop} onReveal={noop}
    generating={false} generateError={null} onExportPdf={noop} exporting={false} exportError={null} onDelete={noop} {...over} />);
const entitlements = (plan: string, rights: readonly 'transfermarkt'[] = []) => parseEntitlements(JSON.parse(JSON.stringify(
  publicSummary(resolveEntitlements({ owner: false, assignment: { plan, validUntil: null }, now: Date.UTC(2026, 9, 29), rights }), []))));

afterEach(() => setEntitlements(null));

describe('liste des dossiers', () => {
  const records = [
    record({ id: 'a', status: 'draft', updatedAt: '2026-10-01T10:00:00.000Z' }),
    record({ id: 'b', status: 'to_observe', updatedAt: '2026-10-03T10:00:00.000Z', player: playerRef(GOALKEEPER) }),
    record({ id: 'c', status: 'to_observe', updatedAt: '2026-10-02T10:00:00.000Z', tags: [] }),
  ];

  it('décompte par statut : tous les statuts, zéro compris', () => {
    expect(statusCounts(records)).toEqual({ draft: 1, to_observe: 2, finalized: 0, archived: 0 });
    expect(statusCounts([])).toEqual({ draft: 0, to_observe: 0, finalized: 0, archived: 0 });
  });

  it('le filtre de statut annonce combien de dossiers il retient', () => {
    const html = renderToStaticMarkup(<ReportList records={records} filters={EMPTY_FILTERS} onFilters={noop} onSelect={noop} />);
    for (const option of ['Brouillon (1)', 'À observer (2)', 'Finalisé (0)', 'Archivé (0)']) expect(html).toContain(option);
    expect(html).toContain('3 dossiers');
    expect(html.match(/data-report-row/g)).toHaveLength(3);
  });

  it('filtres : statut, recherche et tag ; du plus récemment modifié au plus ancien', () => {
    expect(filterRecords(records, EMPTY_FILTERS).map(r => r.id)).toEqual(['b', 'c', 'a']);
    expect(filterRecords(records, { ...EMPTY_FILTERS, status: 'to_observe' }).map(r => r.id)).toEqual(['b', 'c']);
    expect(filterRecords(records, { ...EMPTY_FILTERS, query: 'gardien' }).map(r => r.id)).toEqual(['b']);
    expect(filterRecords(records, { ...EMPTY_FILTERS, tag: 'prêt' }).map(r => r.id)).toEqual(['b', 'a']);
  });

  it('aucun dossier pour les filtres : état vide expliqué', () => {
    const html = renderToStaticMarkup(<ReportList records={records} filters={{ ...EMPTY_FILTERS, query: 'introuvable' }} onFilters={noop} onSelect={noop} />);
    expect(html).toContain('Aucun dossier ne correspond aux filtres.');
    expect(html).toContain('0 dossier sur 3');
  });
});

describe('dossier : actions, états et aides', () => {
  it('actions nommées : fiche, deux exports PDF, suppression', () => {
    const html = dossier({ onOpenPlayer: noop });
    expect(html).toContain('role="group" aria-label="Actions du dossier"');
    expect(html).toContain('aria-label="Voir la fiche de Attaquant Fixture"');
    expect(html).toContain('aria-label="Exporter le rapport de synthèse en PDF"');
    expect(html).toContain('aria-label="Exporter le rapport complet en PDF"');
    expect(html).toMatch(/Supprimer<\/button>/);
    // Suppression confirmée dans une boîte de dialogue : aucune confirmation en ligne, rien d'ouvert au départ
    expect(html).not.toContain('Oui, supprimer');
    expect(html).not.toContain('alertdialog');
  });

  it('export en cours : bouton occupé et toujours focalisable, état annoncé ; export terminé : nom du fichier annoncé', () => {
    const busy = dossier({ exporting: true });
    expect(busy).toMatch(/aria-busy="true"[^>]*aria-disabled="true"|aria-disabled="true"[^>]*aria-busy="true"/);
    expect(busy).toMatch(/<p role="status" aria-live="polite"[^>]*>Export du PDF en cours…<\/p>/);
    const done = dossier({ exportDone: 'PDF téléchargé (6 pages) : Tessera_Attaquant_Fixture_2026-27_2026-10-29.pdf' });
    expect(done).toMatch(/<p role="status" aria-live="polite"[^>]*>PDF téléchargé \(6 pages\) : Tessera_Attaquant_Fixture_2026-27_2026-10-29\.pdf<\/p>/);
    expect(dossier()).toMatch(/<p role="status" aria-live="polite"[^>]*><\/p>/);
  });

  it('export en échec : message et bouton pour réessayer', () => {
    const html = dossier({ exportError: 'L\'export PDF a échoué. Réessayez.' });
    expect(html).toMatch(/role="alert"[^>]*>.*L&#x27;export PDF a échoué\. Réessayez\..*Réessayer/s);
  });

  it('synthèse : génération en cours annoncée, échec avec reprise, absence expliquée', () => {
    expect(dossier({ onGenerate: noop, generating: true })).toContain('Rédaction en cours (10 à 60 s)…');
    expect(dossier({ onGenerate: noop, generateError: 'Quota atteint.' })).toContain('Quota atteint.');
    const empty = renderToStaticMarkup(<ReportDossier record={record()} curves={null} dataIndex={null} onStatus={noop} onTags={noop} onRole={noop} onAddObservation={noop}
      onUpdateObservation={noop} onRemoveObservation={noop} onBlind={noop} onReveal={noop} generating={false} generateError={null} onExportPdf={noop} exporting={false} exportError={null} onDelete={noop} />);
    expect(empty).toContain('Aucune synthèse IA.');
    expect(empty).toContain('Aucune observation.');
    expect(empty).toContain('Sans synthèse : partez des forces et limites statistiques (bloc C).');
  });

  it('aides ouvertes au clic (clavier et toucher), une par bloc, chacune nommée', () => {
    const html = dossier();
    const labels = [...html.matchAll(/aria-label="(Aide : [^"]+)"[^>]*data-help-tip=""|data-help-tip=""[^>]*aria-label="(Aide : [^"]+)"/g)].map(m => m[1] ?? m[2]);
    expect(labels).toEqual(['Aide : évaluation en aveugle', 'Aide : contexte data', 'Aide : snapshot statistique', 'Aide : impact et valeur', 'Aide : projection', 'Aide : synthèse Tessera',
      'Aide : priorités d&#x27;observation', 'Aide : observations humaines']);
    expect(new Set(labels).size).toBe(labels.length);
    // Plus d'infobulle au survol seul
    expect(html).not.toContain('data-tip-wide');
  });

  it('observations : modifier et supprimer nomment l\'observation', () => {
    const html = dossier();
    expect(html).toContain('aria-label="Modifier l&#x27;observation live du 27/10/2026"');
    expect(html).toContain('aria-label="Supprimer l&#x27;observation live du 27/10/2026"');
  });

  it('nom du produit : Tessera dans les libellés, le contenu du dossier n\'est pas réécrit', () => {
    const html = dossier();
    expect(html).toContain('Synthèse Tessera');
    expect(html).toContain('Estimation statistique Tessera');
    expect(html).not.toContain('ScoutVision');
    expect(html).toContain('Point de synthèse fictif.');
    expect(html).toContain('Vérifier en vidéo les appels en profondeur.');
  });
});

describe('dossier : droits du compte', () => {
  it('propriétaire (aucune offre) : valeur de marché, estimation et export affichés', () => {
    const html = dossier();
    expect(html).toContain('Valeur de marché Transfermarkt');
    expect(html).toContain('12 M€');
    expect(html).toContain('Valeur et performance');
    expect(html).not.toContain('data-market-locked');
  });

  it('compte sans le droit sur la valeur de marché : rien d\'affiché même si le dossier les contient, motif expliqué ; le reste est intact', () => {
    setEntitlements(entitlements('pro'));
    const html = dossier();
    for (const text of ['Valeur de marché Transfermarkt', 'Estimation statistique', '12 M€', '9,5 M€', 'Valeur et performance', '>Contrat<']) expect(html, text).not.toContain(text);
    expect(html).toContain('data-market-locked');
    expect(html).toContain('Valeur de marché, contrat et estimation : fonction indisponible pour le moment.');
    expect(html).toContain('Impact (RAPM)');
    expect(html).toContain('Rôle principal');
    expect(html).toContain('Point de synthèse fictif.');
  });

  it('offre sans export PDF : mention à la place des boutons d\'export', () => {
    setEntitlements(entitlements('free'));
    const html = dossier();
    expect(html).not.toContain('Exporter le rapport de synthèse en PDF');
    expect(html).not.toContain('PDF complet');
    expect(html).toContain('Export PDF');
  });

  it('évaluation en aveugle : chiffres masqués, export toujours proposé', () => {
    const html = renderToStaticMarkup(<ReportDossier record={record({ evaluation: { blind: true } as never })} curves={null} dataIndex={null} onStatus={noop} onTags={noop} onRole={noop}
      onAddObservation={noop} onUpdateObservation={noop} onRemoveObservation={noop} onBlind={noop} onReveal={noop} generating={false} generateError={null} onExportPdf={noop} exporting={false} exportError={null} onDelete={noop} />);
    expect(html).toContain('Dossier en aveugle');
    expect(html).not.toContain('12 M€');
    expect(html).toContain('Exporter le rapport de synthèse en PDF');
  });
});

describe('dossier : écran étroit', () => {
  it('les commandes d\'un bloc (version, nouvelle synthèse) passent à la ligne au lieu de sortir du panneau', () => {
    const two = record({ generatedSummaries: [SUMMARY, { ...SUMMARY, id: 's2' }] });
    const html = renderToStaticMarkup(<ReportDossier record={two} curves={null} dataIndex={null} onStatus={noop} onTags={noop} onRole={noop} onAddObservation={noop} onUpdateObservation={noop}
      onRemoveObservation={noop} onBlind={noop} onReveal={noop} onGenerate={noop} generating={false} generateError={null} onExportPdf={noop} exporting={false} exportError={null} onDelete={noop} />);
    // Régression : l'en-tête de bloc ne passait pas à la ligne et son groupe de commandes ne pouvait pas rétrécir (hors écran à 320 px)
    expect(html).toMatch(/<div class="flex flex-wrap items-start justify-between[^"]*"><h3[^>]*>.*?Synthèse Tessera.*?<\/h3><div class="flex flex-wrap items-center gap-2 min-w-0 max-w-full">/s);
    expect(html).not.toMatch(/<div class="flex items-center gap-2 shrink-0"><label class="sv-label/);
    expect(html).toMatch(/<select[^>]*class="[^"]*max-w-full[^"]*"[^>]*aria-label="Version de la synthèse"|<select[^>]*aria-label="Version de la synthèse"[^>]*class="[^"]*max-w-full/);
  });
});
