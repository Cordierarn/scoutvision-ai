/**
 * Tessera - page d'accueil publique (phase 5D-R, « Evidence Assembly Room »)
 *
 * Récit : des fragments de données deviennent un dossier argumenté. Ordre imposé par le brief de la phase :
 * en-tête, accroche (dossier en cours d'assemblage), du signal à la preuve, une seule séquence de défilement
 * (besoin → filtrage → comparaison → contexte → rapport), salle de comparaison, travail de recrutement (fonctions
 * confirmées seulement), aperçus des modules, preuves et gouvernance (phase 5F), méthode sur un profil fictif,
 * appel final.
 *
 * Règles de contenu : ce qu'une offre comprend vient du catalogue (availability) ; aucune fonction retenue n'est
 * présentée comme disponible ; aucun prix, client, témoignage, chiffre d'usage, couverture chiffrée ou précision ;
 * toutes les valeurs sont fictives et le disent (components/site/synthetic.ts), les définitions (rôles, libellés,
 * seuils) sont celles de l'application. Le terrain n'apparaît que comme support de données (réseau de passes).
 */
import React from 'react';
import { ArrowRight, Bot, Database, EyeOff, FileText, LockKeyhole, Scale, ShieldCheck, SquareDashed } from 'lucide-react';
import type { CustomerFeatureId } from '../../server/entitlements/plans';
import { DEFAULT_ROLE_PRESETS, ROLE_CATEGORIES } from '../../utils/rolePresets';
import { buildTessellation } from '../player/profileTessellation.ts';
import { metricLabel, styleLabel } from '../../utils/labels';
import { PERCENTILE_TIERS, TIER_ORDER, percentileTier } from '../../theme/percentile';
import type { SiteContext } from './context';
import { availability } from './availability';
import { ProductProof, accessCta, withheldSentence } from './sections';
import { Cta } from './SiteLayout';
import {
  DossierProgress, EditorialHero, EvidenceFragment, MetricAnnotation, MotionBoundary, OfferPair, OfferTag,
  ProductViewport, ScrollNarrative, SectionTransition, assembleVars, siteNumberFormat,
} from './primitives';
import {
  COMPARISON_CANDIDATES, COMPARISON_ROWS, EXAMPLE_CONSTRAINTS, EXAMPLE_LABELS, FICTIONAL_PROFILE, FUNNEL_EXAMPLE,
  NETWORK_EXAMPLE, RELIABILITY_EXAMPLE, REPORT_EXAMPLE, SCOUT_OBSERVATION, SIGNAL_EXAMPLE, SIMILARITY_EXAMPLE,
  TABLE_EXAMPLE, TABLE_EXAMPLE_FILTERS, TEAM_STYLE_EXAMPLE, WATCHLIST_EXAMPLE, fictionalPlayer,
} from './synthetic';
import { SITE_SIGNATURE } from './routes';

const fr = siteNumberFormat();
const fr1 = siteNumberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fr2 = siteNumberFormat({ minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pctShare = (v: number) => `${fr.format(Math.round(v * 100))} %`;

/** « de » élidé devant une voyelle (« d'Élian Torvel ») ; apostrophe droite, comme le reste de la page */
export const ofName = (name: string) => (/^[aeiouyàâäéèêëîïôöùûüœ]/iu.test(name) ? `d'${name}` : `de ${name}`);

/** Paliers de l'application en toutes lettres, du plus haut au plus bas : « 90 et plus : élite », « 31 à 69 : moyenne » */
export const TIER_LEGEND = TIER_ORDER.map((id, i) => {
  const { min, label } = PERCENTILE_TIERS[id];
  const max = i === 0 ? null : PERCENTILE_TIERS[TIER_ORDER[i - 1]].min - 1;
  const range = max === null ? `${min} et plus` : min === 0 ? `${max} et moins` : `${min} à ${max}`;
  return `${range} : ${label.toLowerCase()}`;
});

const DOSSIER_STEPS = ['Besoin', 'Filtrage', 'Comparaison', 'Contexte', 'Rapport'];

// ============================================
// ACCROCHE : LE DOSSIER EN COURS D'ASSEMBLAGE
// ============================================

/** Provenance d'une tuile dans sa rangée : la première vient de la gauche, la dernière de la droite, celles du milieu
 * du haut ; les pièces voisines convergent sans jamais se recouvrir pendant l'assemblage */
const tileFrom = (j: number, n: number): 'left' | 'right' | 'up' => (n === 1 ? 'up' : j === 0 ? 'left' : j === n - 1 ? 'right' : 'up');

/** Tessellation de profil du rôle d'exemple : fonction de mise en page du produit, percentiles fictifs */
const HeroDossier: React.FC = () => {
  const p = FICTIONAL_PROFILE;
  const preset = DEFAULT_ROLE_PRESETS[p.role];
  const tess = buildTessellation(fictionalPlayer(), preset)!;
  let order = 0;
  return (
    <figure className="site-dossier" aria-labelledby="dossier-titre" data-motion="assemble">
      <div className="site-proof-head">
        <div>
          <p id="dossier-titre" className="site-proof-title">Dossier : {p.name}</p>
          <p className="site-note">{p.positionLabel} · {p.competition} · {p.season}</p>
        </div>
        <p className="site-flag">Profil fictif</p>
      </div>

      <div className="site-tess">
        <p className="site-tess-title">
          Rôle visé : <strong>{p.role}</strong> · indice du rôle <strong className="tabular-nums">{tess.index ?? 'N/D'}</strong>{' '}sur 100
        </p>
        {tess.rows.map(r => (
          <div key={r.id} className="site-tess-row">
            <p className="site-tess-family">{r.label} <span className="tabular-nums">{pctShare(r.share)}</span></p>
            <ul className="site-tess-tiles" style={{ '--cols': r.columns } as React.CSSProperties}>
              {r.tiles.map((t, j) => {
                const i = order++;
                const selected = t.metric === 'Progressive passes per 90';
                return (
                  <li key={t.metric} className="site-tile" data-tier={t.tier ?? undefined} data-missing={t.percentile === null || undefined}
                    data-selected={selected || undefined}
                    style={{ ...assembleVars(i, tileFrom(j, r.tiles.length)), '--span': t.columns } as React.CSSProperties}>
                    <span className="site-tile-label">{metricLabel(t.metric)}</span>
                    <span className="site-tile-value">
                      {t.percentile === null ? <>N/D<span className="sr-only"> (donnée absente)</span></> : <>P{t.percentile}<span className="sr-only">, palier {PERCENTILE_TIERS[t.tier!].label.toLowerCase()}</span></>}
                      {selected && <span className="sr-only"> (pièce sélectionnée)</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>

      {/* Une ou deux pièces de même largeur par rangée : intitulés sur une ligne, corps alignés, gouttière commune */}
      <ul className="site-frags">
        <EvidenceFragment kind="Population" order={order++} from="left">
          {fr.format(p.population)} {p.populationLabel} du même niveau de compétition, saison {p.season}
        </EvidenceFragment>
        <EvidenceFragment kind="Fiabilité de l'échantillon" order={order++} from="right">
          {fr.format(p.minutes)} minutes, soit environ {p.fullMatches} matchs complets
        </EvidenceFragment>
        <EvidenceFragment kind="Observation du scout" order={order++} from="left">
          {SCOUT_OBSERVATION.source} · {SCOUT_OBSERVATION.dimension} : {SCOUT_OBSERVATION.rating} sur 5 <span className="site-nobr">({SCOUT_OBSERVATION.ratingLabel})</span>
        </EvidenceFragment>
        <EvidenceFragment kind="Statut" order={order++} from="right">
          À observer en direct avant toute conclusion
        </EvidenceFragment>
      </ul>
      <figcaption className="site-note site-proof-caption">
        Profil fictif : nom, compétition, valeurs et observation inventés pour l'exemple. Tuiles : critères du rôle
        {' '}{p.role} du Chasseur de pépites, largeur selon leur poids dans la définition du rôle, couleur selon le palier de
        percentile, valeur toujours écrite ; tuile absente en pointillé. L'indice du rôle est un composite de percentiles,
        pas une note du joueur.
      </figcaption>
    </figure>
  );
};

// ============================================
// DU SIGNAL À LA PREUVE
// ============================================

const SignalChain: React.FC = () => {
  const s = SIGNAL_EXAMPLE;
  const p = FICTIONAL_PROFILE;
  const steps: { kind: string; value: React.ReactNode; note: React.ReactNode }[] = [
    { kind: 'Donnée brute', value: fr.format(s.total), note: `${s.metric.toLowerCase()} sur la saison` },
    { kind: 'Par 90 minutes', value: fr1.format(s.per90), note: `par 90 minutes, sur ${fr.format(p.minutes)} minutes jouées` },
    { kind: 'Percentile', value: `P${s.percentile}`, note: `parmi ${fr.format(p.population)} ${p.populationLabel} du même niveau, saison ${p.season} : palier ${PERCENTILE_TIERS[percentileTier(s.percentile)].label.toLowerCase()}` },
    { kind: 'Fiabilité', value: `${s.reliability} %`, note: 'de signal dans cette valeur, d\'après les minutes jouées : fiable à partir de 70 %' },
    { kind: 'Pièce du dossier', value: <span className="site-chain-piece">{EXAMPLE_LABELS['Progressive passes per 90']} · P{s.percentile}</span>, note: 'versée avec son percentile, sa population et sa saison ; absente, elle resterait « N/D »' },
  ];
  return (
    <figure className="site-chain-figure" aria-labelledby="chaine-titre">
      <p id="chaine-titre" className="sr-only">Une mesure, de la donnée brute à la pièce du dossier (exemple fictif)</p>
      <ol className="site-chain">
        {steps.map((st, i) => (
          <li key={st.kind} className="site-chain-step" style={{ '--ci': i } as React.CSSProperties}>
            <p className="site-eyebrow"><span className="site-index">{i + 1}</span>{st.kind}</p>
            <p className="site-chain-value">{st.value}</p>
            <p className="site-note">{st.note}</p>
          </li>
        ))}
      </ol>
      <figcaption className="site-note mt-6">Exemple fictif : {s.metric.toLowerCase()} {ofName(p.name)}, valeurs inventées et cohérentes entre elles.</figcaption>
    </figure>
  );
};

// ============================================
// SÉQUENCE : DE LA DEMANDE AU DOSSIER
// ============================================

const roleCategoryLabel = (key: string | undefined) => ROLE_CATEGORIES.find(c => c.key === key)?.label ?? '';

const NeedFigure: React.FC = () => {
  const p = FICTIONAL_PROFILE;
  const preset = DEFAULT_ROLE_PRESETS[p.role];
  return (
    <ProductViewport id="seq-besoin" path="Analyse" module="Chasseur de pépites" flag="Définition réelle du rôle · contraintes d'exemple">
      <DossierProgress steps={DOSSIER_STEPS} current={0} />
      {/* Trois éléments de la boîte flex : l'écart de la boîte de part et d'autre du point */}
      <p className="site-vp-heading">{p.role}<span className="site-note" aria-hidden="true">·</span><span className="site-note">{roleCategoryLabel(preset.category)}</span></p>
      {preset.description && <p className="site-text">{preset.description}</p>}
      <dl className="site-vp-dl">
        <div>
          <dt>Critères éliminatoires <span className="site-note site-nobr">(percentile minimum)</span></dt>
          <dd><ul>{Object.entries(preset.metrics).map(([k, v]) => <li key={k}><span>{metricLabel(k)}</span><span className="site-vp-num">P{v} au moins</span></li>)}</ul></dd>
        </div>
        <div>
          <dt>Critères de classement</dt>
          <dd><ul>{Object.keys(preset.weights ?? {}).map(k => <li key={k}><span>{metricLabel(k)}</span></li>)}</ul></dd>
        </div>
        <div>
          <dt>Vos contraintes</dt>
          <dd><ul>{EXAMPLE_CONSTRAINTS.map(c => <li key={c}><span>{c}</span></li>)}</ul></dd>
        </div>
      </dl>
    </ProductViewport>
  );
};

const FilterFigure: React.FC = () => {
  const f = FUNNEL_EXAMPLE;
  const max = f.steps[0].n;
  return (
    <ProductViewport id="seq-filtrage" path="Analyse" module="Chasseur de pépites · entonnoir"
      caption={`Saison ${f.season}. Effectifs fictifs.`}>
      <DossierProgress steps={DOSSIER_STEPS} current={1} />
      <ol className="site-funnel">
        {f.steps.map((s, i) => (
          <li key={s.label} data-last={i === f.steps.length - 1 || undefined}>
            <span className="site-funnel-bar" aria-hidden="true"><span style={{ width: `${Math.max(2, (s.n / max) * 100)}%` }} /></span>
            <span className="site-funnel-text"><strong className="tabular-nums">{fr.format(s.n)}</strong> {s.label}</span>
          </li>
        ))}
      </ol>
      <p className="site-funnel-missing"><SquareDashed className="w-4 h-4 shrink-0" aria-hidden /><span><strong className="tabular-nums">{f.insufficientData}</strong> données insuffisantes : un percentile éliminatoire manque. Non éligibles, jamais comptés comme P0.</span></p>
    </ProductViewport>
  );
};

const CompareFigure: React.FC = () => {
  const s = SIMILARITY_EXAMPLE;
  const p = FICTIONAL_PROFILE;
  return (
    <ProductViewport id="seq-comparaison" path="Analyse" module="Joueurs similaires · Pourquoi similaire ?">
      <DossierProgress steps={DOSSIER_STEPS} current={2} />
      <p className="site-vp-heading">{s.candidate}, proche {ofName(p.name)}</p>
      <p className="site-vp-stat"><span className="tabular-nums">{s.score}</span> <span className="site-note">sur 100 · {s.comparable} métriques comparables sur {s.components}</span></p>
      <div className="site-vp-cols">
        <div>
          <p className="site-eyebrow">Plus proches</p>
          <ul className="site-vp-list">{s.closest.map(c => <li key={c.label}><span>{c.label}</span><span className="site-vp-num">écart {c.gap}</span></li>)}</ul>
        </div>
        <div>
          <p className="site-eyebrow">Plus différents</p>
          <ul className="site-vp-list">{s.furthest.map(c => <li key={c.label}><span>{c.label}</span><span className="site-vp-num">écart {c.gap}</span></li>)}</ul>
        </div>
      </div>
      <p className="site-note">Écarts en points de percentile.</p>
    </ProductViewport>
  );
};

const ContextFigure: React.FC<{ ctx: SiteContext }> = ({ ctx }) => {
  const p = FICTIONAL_PROFILE;
  return (
    <ProductViewport id="seq-contexte" path="Analyse" module="Fiche joueur · contexte">
      <DossierProgress steps={DOSSIER_STEPS} current={3} />
      <dl className="site-vp-dl">
        <div>
          <dt>Population de référence</dt>
          <dd>{fr.format(p.population)} {p.populationLabel} · {p.competition} (niveau de compétition) · {p.season}</dd>
        </div>
        <div>
          <dt>Fiabilité de l'échantillon</dt>
          <dd>
            <p className="site-note">{fr.format(p.minutes)} minutes, soit environ {p.fullMatches} matchs complets.</p>
            <ul>
              {RELIABILITY_EXAMPLE.map(r => <li key={r.metric}><span>{EXAMPLE_LABELS[r.metric]}</span><span className="site-vp-num">{r.share} % · {r.level}</span></li>)}
            </ul>
          </dd>
        </div>
        <div>
          <dt>Équipe</dt>
          <dd>Style observé : {styleLabel(TEAM_STYLE_EXAMPLE).toLowerCase()} (nommé à partir de dix matchs) · <span className="site-nobr">{EXAMPLE_LABELS['Pass share, %']} : P{p.percentiles['Pass share, %']}</span></dd>
        </div>
        <div data-withheld>
          <dt>Projection dans votre équipe</dt>
          <dd><OfferPair label="Recrutement :" text={availability('recruitment.use', ctx)} /></dd>
        </div>
      </dl>
    </ProductViewport>
  );
};

const ReportFigure: React.FC<{ ctx: SiteContext }> = ({ ctx }) => {
  const p = FICTIONAL_PROFILE;
  return (
    <ProductViewport id="seq-rapport" path="Scouting" module="Rapports de scouting · dossier">
      <DossierProgress steps={DOSSIER_STEPS} current={4} />
      <p className="site-vp-heading"><span>{p.name} · {p.season}</span> <span className="site-status">À observer</span></p>
      <p className="site-vp-blind"><EyeOff className="w-4 h-4 shrink-0" aria-hidden /><span>Évaluation en aveugle : chiffres masqués jusqu'à la première note globale du scout.</span></p>
      <table className="site-vp-table">
        <caption className="sr-only">Écart entre la note du scout et la bande de percentile (exemple fictif)</caption>
        <thead><tr><th scope="col">Critère du rôle</th><th scope="col">Note du scout</th><th scope="col">Percentile</th></tr></thead>
        <tbody>
          {REPORT_EXAMPLE.map(r => {
            const measured = r.criterion in EXAMPLE_LABELS ? r.criterion as keyof typeof EXAMPLE_LABELS : null;
            return (
              <tr key={r.criterion}>
                <th scope="row">{measured ? EXAMPLE_LABELS[measured] : r.criterion}</th>
                <td>{r.rating} sur 5</td>
                <td>{measured ? `P${p.percentiles[measured]} (bande ${r.band})` : 'non mesurée'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="site-vp-tags">
        <OfferPair label="Export PDF" text={availability('export.pdf', ctx)} />
        <OfferPair label="Rédaction par l'IA" text={availability('ai.scout_report', ctx)} />
      </p>
    </ProductViewport>
  );
};

const Narrative: React.FC<{ ctx: SiteContext }> = ({ ctx }) => (
  <ScrollNarrative
    label="De la demande au dossier, en cinq étapes"
    steps={[
      {
        key: 'besoin',
        title: 'Besoin : décrire le profil recherché',
        text: <p>Le Chasseur de pépites part de l'un des 27 rôles tactiques, regroupés en neuf catégories, ou d'un rôle que vous composez. Un rôle fixe des critères éliminatoires, un percentile minimum parmi les joueurs du même poste et du même niveau de compétition, puis des critères de classement pondérés. Vous ajoutez vos contraintes d'âge et de temps de jeu.</p>,
        note: <OfferPair label="Chasseur de pépites :" text={availability('prospects.use', ctx)} />,
        figure: <NeedFigure />,
      },
      {
        key: 'filtrage',
        title: 'Filtrage : réduire le\u00a0champ sans rien deviner',
        text: <p>L'entonnoir dit combien de joueurs franchissent chaque étape : poste, contraintes, profil, critères du rôle. Un joueur à qui manque un percentile éliminatoire est compté à part, en « données insuffisantes » : ni éligible, ni noté zéro. Les joueurs à faible temps de jeu ont leur propre onglet, avec des valeurs tempérées et un intervalle à 90 %.</p>,
        note: <OfferPair label="Petits temps de jeu :" text={availability('prospects.small_samples', ctx)} />,
        figure: <FilterFigure />,
      },
      {
        key: 'comparaison',
        title: 'Comparaison : mêmes axes, écarts expliqués',
        text: <p>Comparaison place jusqu'à quatre joueurs sur les mêmes axes. Joueurs similaires cherche les profils proches d'un joueur de référence : le score vaut 100 moins l'écart moyen de percentile sur les douze métriques fixes du poste, et il n'est affiché qu'à partir de huit métriques comparables. « Pourquoi similaire ? » montre les composantes qui le portent.</p>,
        note: <><OfferPair label="Comparaison :" text={availability('comparison.use', ctx)} /><OfferPair label="Joueurs similaires :" text={availability('similarity.use', ctx)} /></>,
        figure: <CompareFigure />,
      },
      {
        key: 'contexte',
        title: 'Contexte : situer chaque chiffre',
        text: <p>Un percentile dit sa population : poste, niveau de compétition, saison. La fiche joueur indique la fiabilité des valeurs par 90 minutes selon le temps de jeu, et l'Analyse d'équipe situe le joueur dans un collectif : style de jeu, réseau de passes, profondeur de l'effectif. Sous cinq matchs, aucun style n'est nommé ; de cinq à neuf, c'est une tendance ; à partir de dix, un style observé. Le module Recrutement projette ensuite un candidat dans votre équipe.</p>,
        note: <OfferPair label="Recrutement :" text={availability('recruitment.use', ctx)} />,
        figure: <ContextFigure ctx={ctx} />,
      },
      {
        key: 'rapport',
        title: 'Rapport : observer, puis décider',
        text: <p>Le rapport de scouting fige les chiffres de la saison et recueille vos observations, en vidéo ou en direct, sur les critères du rôle et sur quatre dimensions que les données ne mesurent pas, comme l'orientation avant réception. En évaluation en aveugle, les chiffres restent masqués jusqu'à votre première note globale, ou jusqu'à ce que vous les révéliez. Note du scout et percentile se lisent côte à côte, sans score fusionné.</p>,
        note: <OfferPair label="Rapports de scouting :" text={availability('reports.dossier', ctx)} />,
        figure: <ReportFigure ctx={ctx} />,
      },
    ]}
  />
);

// ============================================
// SALLE DE COMPARAISON
// ============================================

/** Hauteur de la bande (viewBox de 208 × STRIP_H) et rangée de chaque candidat : carré 4,5 ± 4 (contour compris), rond
 * 14 ± 3,3, triangle 19,7 à 26,5 ; au moins 2,2 unités (environ 4 px à 1 440 px) entre deux rangées, si bien que deux
 * marqueurs de valeurs voisines restent séparés */
export const STRIP_H = 28;
export const MARK_Y = { A: 4.5, B: 14, C: 23.5 } as const;

const Marker: React.FC<{ shape: 'square' | 'circle' | 'triangle'; x: number; y: number; selected?: boolean }> = ({ shape, x, y, selected }) => {
  if (shape === 'square') return <rect x={x - 3.2} y={y - 3.2} width={6.4} height={6.4} className={`site-mk site-mk-a${selected ? ' site-mk-sel' : ''}`} />;
  if (shape === 'circle') return <circle cx={x} cy={y} r={3.3} className="site-mk site-mk-b" />;
  return <path d={`M${x} ${y - 3.8}L${x + 3.8} ${y + 3}H${x - 3.8}Z`} className="site-mk site-mk-c" />;
};

/** Légende : forme, nom, rôle de la couleur ; le cuivre signale le candidat sélectionné */
const LegendShape: React.FC<{ shape: 'square' | 'circle' | 'triangle'; selected: boolean }> = ({ shape, selected }) => (
  <svg viewBox="0 0 12 12" width="14" height="14" aria-hidden="true" className="shrink-0"><Marker shape={shape} x={6} y={6.4} selected={selected} /></svg>
);

const ComparisonRoom: React.FC = () => {
  const p = FICTIONAL_PROFILE;
  return (
    <figure className="site-room" aria-labelledby="salle-legende">
      <div className="site-room-head">
        <p id="salle-legende" className="site-proof-title">{`Percentiles, de 0 à 100, parmi les\u00a0${p.populationLabel} du\u00a0même niveau de\u00a0compétition, saison ${p.season}`}</p>
        <p className="site-flag">Données fictives</p>
      </div>
      <ul className="site-legend" aria-label="Légende">
        {COMPARISON_CANDIDATES.map(c => (
          <li key={c.id}><LegendShape shape={c.shape} selected={c.selected} /><span>{c.id} : {c.name}{c.selected && <span className="site-room-strip-note"> (sélectionné, contour cuivre)</span>}</span></li>
        ))}
        <li><span className="site-legend-missing" aria-hidden="true">N/D</span><span>donnée absente<span className="site-room-strip-note"> : aucun repère</span></span></li>
      </ul>
      <table className="site-room-table">
        <caption className="sr-only">Comparaison de trois candidats fictifs, percentiles par métrique</caption>
        <thead>
          <tr>
            <th scope="col">Métrique</th>
            {COMPARISON_CANDIDATES.map(c => <th key={c.id} scope="col" className="site-num"><abbr title={c.name}>{c.id}</abbr></th>)}
            <th className="site-room-strip-h" aria-hidden="true"><span className="site-room-axis"><span>0</span><span>50</span><span>100</span></span></th>
          </tr>
        </thead>
        <tbody>
          {COMPARISON_ROWS.map(r => (
            <tr key={r.metric}>
              <th scope="row">{EXAMPLE_LABELS[r.metric]}</th>
              {COMPARISON_CANDIDATES.map(c => {
                const v = r.values[c.id];
                return <td key={c.id} className="site-num">{v === null ? <span className="site-nd">N/D<span className="sr-only"> (donnée absente)</span></span> : `P${v}`}</td>;
              })}
              <td className="site-room-strip" aria-hidden="true">
                <svg viewBox={`0 0 208 ${STRIP_H}`} preserveAspectRatio="none" focusable="false">
                  <line x1="4" x2="204" y1={STRIP_H / 2} y2={STRIP_H / 2} className="site-strip-track" />
                  {[25, 50, 75].map(q => <line key={q} x1={4 + q * 2} x2={4 + q * 2} y1="3" y2={STRIP_H - 3} className={q === 50 ? 'site-strip-mid' : 'site-strip-tick'} />)}
                  {/* Candidat sélectionné dessiné en dernier, au-dessus des autres */}
                  {[...COMPARISON_CANDIDATES].sort((a, b) => Number(a.selected) - Number(b.selected)).map(c => {
                    const v = r.values[c.id];
                    return v === null ? null : <Marker key={c.id} shape={c.shape} x={4 + v * 2} y={MARK_Y[c.id]} selected={c.selected} />;
                  })}
                </svg>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <figcaption className="site-note site-proof-caption">
        Lecture : A devance B et C en progression et en circulation ; B gagne plus de duels au sol et récupère davantage ;
        C crée autant que A, mais son taux de duels au sol manque. Rien ici ne classe les candidats : la vidéo tranche.
        Noms et valeurs fictifs.
      </figcaption>
    </figure>
  );
};

// ============================================
// TRAVAIL DE RECRUTEMENT
// ============================================

interface WorkStage { stage: string; text: string; features: { id: CustomerFeatureId; label: string }[] }

const WORK: WorkStage[] = [
  { stage: 'Repérer', text: 'Base joueurs triable, filtres combinés sur les statistiques et le profil ; Chasseur de pépites par rôle.', features: [{ id: 'players.read', label: 'Base joueurs et fiches' }, { id: 'prospects.use', label: 'Chasseur de pépites' }] },
  { stage: 'Comparer', text: 'Jusqu\'à quatre joueurs sur les mêmes axes ; profils proches d\'un joueur de référence.', features: [{ id: 'comparison.use', label: 'Comparaison' }, { id: 'similarity.use', label: 'Joueurs similaires' }] },
  { stage: 'Situer', text: 'Style de jeu, rangs dans la compétition, profondeur de l\'effectif et réseau de passes d\'une équipe.', features: [{ id: 'teams.analyze', label: 'Analyse d\'équipe' }, { id: 'teams.networks', label: 'Réseaux de passes' }] },
  { stage: 'Suivre', text: 'Les joueurs à revoir, avec vos notes et vos étiquettes, gardés dans votre navigateur et séparés par compte.', features: [{ id: 'watchlist.use', label: 'Liste de suivi' }, { id: 'export.csv', label: 'Export CSV' }] },
  { stage: 'Documenter', text: 'Un dossier par joueur et par saison : chiffres figés, observations, évaluation en aveugle, statut.', features: [{ id: 'reports.dossier', label: 'Rapports de scouting' }, { id: 'export.pdf', label: 'Export PDF' }] },
  { stage: 'Rédiger', text: 'Rapport, comparaison commentée, assistant du Chasseur et analyse d\'adversaire, rédigés à partir de faits structurés et contrôlés par le serveur, dans la limite du quota de l\'offre.', features: [{ id: 'ai.scout_report', label: 'Rédaction par l\'IA' }] },
  { stage: 'Recruter', text: 'Comparer des candidats projetés au titulaire en place et aux besoins de l\'équipe.', features: [{ id: 'recruitment.use', label: 'Recrutement' }] },
];

const Workflow: React.FC<{ ctx: SiteContext }> = ({ ctx }) => (
  <ol className="site-ledger">
    {WORK.map((w, i) => (
      <li key={w.stage} className="site-ledger-row">
        <p className="site-ledger-index tabular-nums" aria-hidden="true">{String(i + 1).padStart(2, '0')}</p>
        <div>
          <h3 className="site-h3">{w.stage}</h3>
          <p className="site-text mt-1">{w.text}</p>
        </div>
        <ul className="site-ledger-tags">
          {w.features.map(f => <li key={f.id}><span className="site-ledger-feature">{f.label}</span><OfferTag text={availability(f.id, ctx)} /></li>)}
        </ul>
      </li>
    ))}
  </ol>
);

// ============================================
// APERÇUS DES MODULES
// ============================================

const TablePreview: React.FC = () => (
  <ProductViewport id="apercu-base" path="Analyse" module="Base joueurs" className="site-vp-wide"
    caption={`Saison ${TABLE_EXAMPLE_FILTERS.season}, tri par passes progressives par 90, décroissant. Données fictives.`}>
    <p className="site-chips"><span className="sr-only">Filtres actifs : </span><span>{TABLE_EXAMPLE_FILTERS.position}</span><span>Minutes jouées : {fr.format(TABLE_EXAMPLE_FILTERS.minMinutes)} au moins</span></p>
    <table className="site-vp-table site-vp-table-data">
      <caption className="sr-only">Extrait fictif de la Base joueurs</caption>
      <thead>
        <tr>
          <th scope="col">Joueur</th>
          <th scope="col" className="site-num">Minutes</th>
          <th scope="col" className="site-num" aria-sort="descending">Passes progressives par 90</th>
        </tr>
      </thead>
      <tbody>
        {TABLE_EXAMPLE.map(r => (
          <tr key={r.name}>
            <th scope="row">{r.name}<span className="site-note block">{r.position}</span></th>
            <td className="site-num">{fr.format(r.minutes)}</td>
            <td className="site-num">{r.value === null ? <span className="site-nd"><span aria-hidden="true">–</span><span className="sr-only">donnée absente</span></span> : fr2.format(r.value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </ProductViewport>
);

const NODE = new Map(NETWORK_EXAMPLE.nodes.map(n => [n.n, n]));

const NetworkPreview: React.FC = () => {
  const net = NETWORK_EXAMPLE;
  const max = Math.max(...net.links.map(l => l.passes));
  const min = Math.min(...net.links.map(l => l.passes));
  return (
    <ProductViewport id="apercu-reseau" path="Équipes" module="Analyse d'équipe · réseau de passes"
      caption={`Saison ${net.season}, ${fr.format(net.matches)} matchs de l'équipe avec un réseau de passes. Positions moyennes des titulaires et liaisons les plus fréquentes, passes dans les deux sens additionnées, par match, sur un terrain de 105\u00a0×\u00a068\u00a0m. Trait : de ${fr1.format(min)} à ${fr1.format(max)} passes par match entre deux joueurs, plus épais quand elles sont plus nombreuses. Équipe et valeurs fictives.`}>
      <p className="site-note site-attack">Sens d'attaque : vers la droite <ArrowRight className="site-attack-arrow" aria-hidden /></p>
      <svg viewBox="-2 -2 109 72" className="site-pitch" role="img" aria-labelledby="reseau-alt">
        <title id="reseau-alt">Réseau de passes fictif : onze titulaires numérotés et huit liaisons, détaillées dans la liste qui suit.</title>
        <g className="site-pitch-lines">
          <rect x="0" y="0" width="105" height="68" />
          <line x1="52.5" y1="0" x2="52.5" y2="68" />
          <circle cx="52.5" cy="34" r="9.15" />
          <rect x="0" y="13.84" width="16.5" height="40.32" />
          <rect x="88.5" y="13.84" width="16.5" height="40.32" />
        </g>
        {NETWORK_EXAMPLE.links.map(l => {
          const a = NODE.get(l.from)!;
          const b = NODE.get(l.to)!;
          return <line key={`${l.from}-${l.to}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="site-net-link" style={{ strokeWidth: 0.5 + (l.passes / max) * 1.6 }} />;
        })}
        {NETWORK_EXAMPLE.nodes.map(n => (
          <g key={n.n}>
            <circle cx={n.x} cy={n.y} r="5.2" className="site-net-node" />
            <text x={n.x} y={n.y} dy="0.35em" className="site-net-num">{n.n}</text>
          </g>
        ))}
      </svg>
      <table className="site-vp-table">
        <caption className="site-note site-caption-top">Liaisons dessinées, de la plus fréquente à la moins fréquente (numéros des titulaires)</caption>
        <thead><tr><th scope="col">Liaison</th><th scope="col" className="site-num">Passes par match</th></tr></thead>
        <tbody>
          {NETWORK_EXAMPLE.links.map(l => (
            <tr key={`${l.from}-${l.to}`}><th scope="row">{l.from} et {l.to}</th><td className="site-num">{fr1.format(l.passes)}</td></tr>
          ))}
        </tbody>
      </table>
    </ProductViewport>
  );
};

const WatchlistPreview: React.FC = () => (
  <ProductViewport id="apercu-suivi" path="Scouting" module="Liste de suivi"
    caption="Notes et étiquettes saisies par le scout, gardées dans le navigateur. Données fictives.">
    <ul className="site-watch">
      {WATCHLIST_EXAMPLE.map(w => (
        <li key={w.name}>
          <p className="site-watch-name">{w.name}</p>
          <p className="site-chips">{w.tags.map(t => <span key={t}>{t}</span>)}</p>
          <p className="site-note">{w.note}</p>
        </li>
      ))}
    </ul>
  </ProductViewport>
);

// ============================================
// GOUVERNANCE
// ============================================

const Governance: React.FC<{ ctx: SiteContext }> = ({ ctx }) => {
  const items: { icon: React.FC<{ className?: string; 'aria-hidden'?: boolean }>; term: string; text: React.ReactNode }[] = [
    { icon: Database, term: 'Des sources tierces', text: 'Les données football viennent de fournisseurs tiers, PitchAPI en tête, et sont préparées par la chaîne de traitement de Tessera. Le pied de chaque page publique nomme la source.' },
    { icon: LockKeyhole, term: 'Le serveur décide', text: 'Ce que votre offre ne comprend pas n\'est jamais remis au navigateur : ni fichier, ni ligne, ni champ, ni appel à l\'IA. Aucune donnée football n\'est envoyée avant la connexion.' },
    { icon: Scale, term: 'Des fonctions encore fermées', text: `Une fonction que le catalogue des offres rattache à une source dont le droit de redistribution commerciale n'est pas confirmé reste fermée à toutes les offres${withheldSentence(ctx)}.` },
    { icon: SquareDashed, term: 'L\'absence reste visible', text: 'Une valeur absente s\'affiche « – » ou « N/D », et un filtre ne la compte jamais comme une valeur.' },
    { icon: Bot, term: 'L\'IA rédige, elle ne calcule pas', text: 'Les analyses IA partent de faits structurés calculés en amont ; le serveur contrôle leur sortie. Aucun score n\'est produit par le modèle.' },
    { icon: ShieldCheck, term: 'Ni publicité, ni pistage', text: 'Aucun traceur publicitaire, aucun cookie de mesure d\'audience. La session vit dans un cookie inaccessible aux scripts.' },
  ];
  return (
    <dl className="site-gov">
      {items.map(({ icon: I, term, text }) => (
        <div key={term} className="site-gov-item">
          <dt className="site-h3"><I className="site-icon" aria-hidden />{term}</dt>
          <dd className="site-text">{text}</dd>
        </div>
      ))}
    </dl>
  );
};

// ============================================
// MÉTHODE (PROFIL FICTIF ANNOTÉ)
// ============================================

const Method: React.FC = () => {
  const p = FICTIONAL_PROFILE;
  return (
    <div className="site-method">
      <ProductProof annotated />
      <dl className="site-annots">
        <MetricAnnotation n={1} term="Une population définie">
          Chaque percentile classe le joueur parmi les {p.populationLabel} du même niveau de compétition, sur la même saison :
          neuf postes de référence, du gardien à l'attaquant de pointe.
        </MetricAnnotation>
        <MetricAnnotation n={2} term="Un palier, une valeur écrite">
          {/* Un palier ne se sépare jamais de ses bornes (« 31 à 69 : » / « moyenne ») */}
          {TIER_LEGEND.map((t, i) => <React.Fragment key={t}>{i > 0 && ' · '}<span className="site-nobr">{t}</span></React.Fragment>)}.
          {' '}La couleur aide à lire, la valeur reste toujours écrite.
        </MetricAnnotation>
        <MetricAnnotation n={3} term="L'absence, en pointillé">
          Une donnée manquante s'affiche « N/D » sur une piste en pointillé. Elle n'est ni une barre vide, ni une moyenne.
        </MetricAnnotation>
        <div className="site-annot">
          <dt className="site-annot-term"><FileText className="site-icon" aria-hidden />Aucun score n'est un verdict</dt>
          <dd className="site-text">Percentiles, indices de rôle et similarités sont des aides au scouting, avec leurs limites écrites. La vidéo et l'observation restent la dernière étape.</dd>
        </div>
      </dl>
    </div>
  );
};

// ============================================
// PAGE
// ============================================

export const HomePage: React.FC<{ ctx: SiteContext }> = ({ ctx }) => {
  const access = accessCta(ctx);
  const actions = (
    <>
      <Cta href="/pricing" track="primary_cta">Voir les offres</Cta>
      <Cta href={access.href} variant="secondary" track={access.track}>{access.label}</Cta>
    </>
  );
  return (
    <>
      <EditorialHero
        id="accroche"
        eyebrow={<>Tessera · <span lang="en">Football intelligence</span></>}
        title={<span lang="en">{SITE_SIGNATURE}</span>}
        lead={<p>Tessera transforme des statistiques éparses en dossiers de recrutement argumentés : chaque percentile dit sa population et sa saison, et une valeur absente reste visible, du profil recherché jusqu'au rapport de scouting.</p>}
        actions={actions}
        figure={<HeroDossier />}
      >
        <p className="site-note site-hero-audience">Pour les cellules de recrutement, les analystes et les directions sportives.</p>
      </EditorialHero>

      <SectionTransition id="signal" index="01" eyebrow="Du signal à la preuve" title={'Un chiffre ne devient une\u00a0preuve qu\'avec son contexte'}
        intro="Une valeur brute ne dit presque rien. Ramenée à 90 minutes, classée dans sa population, pesée par son temps de jeu, elle peut entrer dans un dossier.">
        <MotionBoundary motion="assemble"><SignalChain /></MotionBoundary>
      </SectionTransition>

      <SectionTransition id="parcours" index="02" eyebrow="De la demande au dossier" tone="surface" title={'Cinq étapes, un\u00a0dossier qui s\'assemble'}
        intro="Tessera ne remplace pas un recruteur : il réduit le champ et rend chaque étape explicite, de la description du profil au rapport.">
        <Narrative ctx={ctx} />
      </SectionTransition>

      <SectionTransition id="comparaison" index="03" eyebrow="Salle de comparaison" title={'Trois candidats, une\u00a0population, les mêmes axes'}
        intro="Comparer, c'est lire des joueurs du même poste, du même niveau et de la même saison sur des axes identiques, sans les réduire à un classement.">
        <ComparisonRoom />
      </SectionTransition>

      <SectionTransition id="travail" index="04" eyebrow="Le travail de recrutement" title="Du repérage au dossier, fonction par fonction"
        intro="Chaque fonction ci-dessous existe dans l'application ; l'étiquette dit quelles offres la comprennent, d'après le catalogue appliqué par le serveur.">
        <Workflow ctx={ctx} />
        <p className="mt-8"><a className="site-link site-link-standalone" href="/features">Toutes les fonctionnalités</a></p>
      </SectionTransition>

      <SectionTransition id="apercus" index="05" eyebrow="Dans l'application" tone="surface" title="Trois modules, en aperçu"
        intro="Aperçus reconstitués à partir des écrans de l'application, avec des données fictives : aucune capture, aucun joueur réel.">
        <div className="site-previews">
          <TablePreview />
          <NetworkPreview />
          <WatchlistPreview />
        </div>
      </SectionTransition>

      <SectionTransition id="gouvernance" index="06" eyebrow="Preuves et gouvernance" title="Ce qui est montré, ce qui est retenu" layout="split"
        intro="La provenance, les droits et les limites font partie de la preuve.">
        <Governance ctx={ctx} />
      </SectionTransition>

      <SectionTransition id="methode" index="07" eyebrow="Méthode" title="Lire un profil : population, palier, absence"
        intro="Pas encore de preuve sur données réelles publiable : la méthode se montre sur un profil fictif, avec les libellés et les paliers de l'application.">
        <Method />
      </SectionTransition>

      <section className="site-section site-tone-surface site-final" aria-labelledby="fin-titre">
        <div className="site-wrap site-final-row">
          <div>
            <h2 id="fin-titre" className="site-h2">{'Assembler le\u00a0prochain dossier'}</h2>
            <p className="site-lead mt-3">Voir ce que comprend chaque offre, ou reprendre là où vous en étiez.</p>
          </div>
          <div className="site-actions">{actions}</div>
        </div>
      </section>
    </>
  );
};
