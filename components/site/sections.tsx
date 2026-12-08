/**
 * Tessera - sections partagées des pages publiques
 *
 * - ProductProof : profil **fictif** (nom, compétition et valeurs inventés, signalés comme tels) dessiné avec les
 *   paliers de percentile et les libellés de l'application (components/site/synthetic.ts). Aucune donnée réelle,
 *   aucune capture de l'application.
 * - PlanTable / PlanCards : comparatif généré depuis le catalogue (planComparison.ts), sans prix.
 * - Faq : réponses vérifiables dans le code et la documentation du dépôt ; rien sur la couverture chiffrée des
 *   données, la précision des modèles ou des clients.
 */
import React from 'react';
import { Check, Minus, Plus } from 'lucide-react';
import { PERCENTILE_TIERS, percentileTier } from '../../theme/percentile';
import { AnnotationMark, ProofFrame, siteNumberFormat } from './primitives';
import { EXAMPLE_LABELS, FICTIONAL_PROFILE, type ExampleMetric } from './synthetic';
import { CUSTOMER_FEATURES, PLANS, type PlanId } from '../../server/entitlements/plans';
import type { SiteContext } from './context';
import { PUBLIC_PLANS, cellText, planComparison, planHighlights, type Cell } from './planComparison';
import { SIGN_IN_PATH, SIGN_UP_PATH } from './routes';
import { Cta } from './SiteLayout';

// ============================================
// PREUVE PRODUIT (profil fictif)
// ============================================

/** Familles et métriques du profil d'exemple : libellés et familles de l'application (utils/metricCategories.ts) */
export const PROOF_ROWS: { family: string; metric: ExampleMetric }[] = [
  { family: 'Création', metric: 'Key passes per 90' },
  { family: 'Création', metric: 'xA per 90' },
  { family: 'Progression', metric: 'Progressive passes per 90' },
  { family: 'Progression', metric: 'Progressive runs per 90' },
  { family: 'Possession / sécurité', metric: 'Accurate passes, %' },
  { family: 'Possession / sécurité', metric: 'Accurate long passes, %' },
  { family: 'Défense / récupération', metric: 'PAdj Recoveries' },
  { family: 'Duels', metric: 'Ground duels won, %' },
  { family: 'Duels', metric: 'Aerial duels won, %' },
];

const fr = siteNumberFormat();

/** Barre de percentile de la marque : piste, repères des quartiles, barre et valeur ; absente : pointillé et N/D */
export const PercentileBar: React.FC<{ pct: number | null }> = ({ pct }) => {
  if (pct === null) {
    return (
      <span className="site-pbar-row">
        <span className="site-pbar site-pbar-missing" aria-hidden="true" />
        <span className="site-pbar-value site-pbar-value-missing">N/D<span className="sr-only"> (donnée absente)</span></span>
      </span>
    );
  }
  const tier = PERCENTILE_TIERS[percentileTier(pct)];
  return (
    <span className="site-pbar-row">
      <span className="site-pbar" aria-hidden="true">
        <span className="site-pbar-fill" style={{ width: `${pct}%`, background: tier.color }} />
      </span>
      <span className="site-pbar-value">P{pct}</span>
    </span>
  );
};

/**
 * Profil fictif en barres de percentile groupées par famille (lecture « Toutes les métriques »).
 * `annotated` : repères numérotés repris par les notes de marge de la section Méthode ; chaque palier garde la place
 * d'un repère, pour que les paliers s'alignent qu'ils en portent un ou non.
 * Sous 640 px, le palier passe sous la valeur (même texte, colonne masquée) : la barre garde une longueur lisible.
 */
export const ProductProof: React.FC<{ annotated?: boolean }> = ({ annotated = false }) => {
  const p = FICTIONAL_PROFILE;
  const mark = (n: number) => (!annotated ? null : n ? <AnnotationMark n={n} /> : <span className="site-annot-mark site-annot-slot" aria-hidden="true" />);
  return (
    <ProofFrame
      id="preuve-titre"
      title={p.name}
      flag="Profil fictif"
      // Le repère 1 reste sur la ligne de « 2 140 minutes » : élément à part de la boîte flex, il passait seul à la ligne
      meta={<span>{p.positionLabel} · {p.competition} · {p.season} · <span className="site-nobr">{fr.format(p.minutes)} minutes{annotated && <AnnotationMark n={1} />}</span></span>}
      caption={<>Profil fictif : nom, compétition et valeurs inventés pour l'exemple. Percentiles par 90 minutes ou en taux, parmi {fr.format(p.population)} {p.populationLabel} du même niveau de compétition, saison {p.season}. Une valeur absente reste « N/D ».</>}
    >
      <table className="site-proof-table">
        <caption className="sr-only">Percentiles du profil fictif, par famille d'actions</caption>
        <thead className="sr-only"><tr><th scope="col">Action</th><th scope="col">Percentile</th><th scope="col" className="site-proof-tier-h">Palier</th></tr></thead>
        <tbody>
          {PROOF_ROWS.map(r => {
            const pct = p.percentiles[r.metric];
            const tier = pct === null ? null : PERCENTILE_TIERS[percentileTier(pct)];
            const n = pct === null && r.metric === 'Aerial duels won, %' ? 3 : r.metric === 'Progressive passes per 90' ? 2 : 0;
            return (
              <tr key={r.metric}>
                <th scope="row"><span className="site-proof-family">{r.family}</span>{EXAMPLE_LABELS[r.metric]}</th>
                <td className="site-proof-bar">
                  <PercentileBar pct={pct} />
                  <span className="site-proof-tier-inline">{tier ? tier.label : 'Absente'}{mark(n)}</span>
                </td>
                <td className="site-proof-tier">{tier ? tier.label : 'Absente'}{mark(n)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ProofFrame>
  );
};

// ============================================
// OFFRES
// ============================================

const CellView: React.FC<{ cell: Cell }> = ({ cell }) => {
  if (cell.kind === 'yes') return <span className="inline-flex items-center gap-1.5 text-ink"><Check className="w-4 h-4 text-pos" aria-hidden />Inclus</span>;
  if (cell.kind === 'no') return <span className="inline-flex items-center gap-1.5 text-ink-3"><Minus className="w-4 h-4" aria-hidden />Non inclus</span>;
  if (cell.kind === 'withheld') return <span className="text-ink-3">Pas encore ouvert</span>;
  return <span className="text-ink">{cellText(cell)}</span>;
};

export const PlanTable: React.FC<{ ctx: SiteContext }> = ({ ctx }) => {
  const groups = planComparison(ctx.withheld);
  return (
    <div className="overflow-x-auto rounded-lg border border-line" role="region" aria-label="Comparatif des offres" tabIndex={0}>
      <table className="w-full min-w-[560px] text-[14px]">
        <caption className="sr-only">Comparatif des offres Free et Pro, tiré du catalogue appliqué par le serveur</caption>
        <thead className="bg-surface">
          <tr>
            <th scope="col" className="px-4 py-3 text-left font-semibold text-ink">Ce qui est compris</th>
            {PUBLIC_PLANS.map(id => <th key={id} scope="col" className="px-4 py-3 text-left font-semibold text-ink w-[30%]">{PLANS[id].label}</th>)}
          </tr>
        </thead>
        {groups.map(g => (
          <tbody key={g.id}>
            <tr className="border-t border-line bg-surface/60">
              <th scope="colgroup" colSpan={PUBLIC_PLANS.length + 1} className="px-4 pt-4 pb-2 text-left site-eyebrow">{g.title}</th>
            </tr>
            {g.rows.map(r => (
              <tr key={r.id} className="border-t border-line">
                <th scope="row" className="px-4 py-2.5 text-left font-normal text-ink-2">
                  {r.label}{r.detail && <span className="block text-xs text-ink-3">{r.detail}</span>}
                </th>
                {PUBLIC_PLANS.map(id => <td key={id} className="px-4 py-2.5"><CellView cell={r.cells[id]} /></td>)}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
};

/** Lien d'accès selon la configuration : inscription si elle est ouverte, sinon connexion (accès sur invitation) */
export function accessCta(ctx: SiteContext): { href: string; label: string; track: string } {
  return ctx.signUpOpen ? { href: SIGN_UP_PATH, label: 'Créer un compte', track: 'signup_started' } : { href: SIGN_IN_PATH, label: 'Se connecter', track: 'sign_in' };
}

export const PlanCards: React.FC<{ ctx: SiteContext }> = ({ ctx }) => {
  const access = accessCta(ctx);
  return (
    <ul className="grid gap-4 md:grid-cols-2">
      {PUBLIC_PLANS.map((id: PlanId) => (
        <li key={id} className="site-card flex flex-col">
          <h3 className="site-h3">{PLANS[id].label}</h3>
          <p className="site-note mt-1">Tarif publié à l'ouverture commerciale</p>
          <ul className="mt-4 space-y-2 text-[15px] text-ink-2 flex-1">
            {planHighlights(id, ctx.withheld).map(h => (
              <li key={h} className="flex gap-2"><Check className="w-4 h-4 mt-1 shrink-0 text-ink-3" aria-hidden /><span>{h}</span></li>
            ))}
          </ul>
          <div className="mt-6">
            <a href={access.href} className="site-cta site-cta-secondary" data-track="plan_selected" data-plan={id}>
              {access.label}<span className="sr-only"> (offre {PLANS[id].label})</span>
            </a>
          </div>
        </li>
      ))}
    </ul>
  );
};

// ============================================
// QUESTIONS FRÉQUENTES
// ============================================

export interface FaqItem { q: string; a: React.ReactNode }

/** « : c'est le cas aujourd'hui de Recrutement, Valeurs de marché et contrats » (libellés du catalogue), ou rien */
export function withheldSentence(ctx: SiteContext): string {
  if (ctx.withheld.length === 0) return '';
  const labels = ctx.withheld.map(f => `« ${CUSTOMER_FEATURES[f].label} »`);
  return ` : c'est le cas aujourd'hui de ${labels.length > 1 ? `${labels.slice(0, -1).join(', ')} et ${labels[labels.length - 1]}` : labels[0]}`;
}

export function faqItems(ctx: SiteContext): FaqItem[] {
  return [
    {
      q: 'Qui peut utiliser Tessera ?',
      a: ctx.signUpOpen
        ? 'Vous pouvez créer un compte. Après confirmation de votre adresse, l\'accès aux données football est ouvert une fois le compte validé par l\'équipe.'
        : 'L\'accès est ouvert sur invitation : les inscriptions sont fermées pour le moment, et chaque compte est validé par l\'équipe avant l\'accès aux données football.',
    },
    {
      q: 'Quelle différence entre Free et Pro ?',
      a: <>Free couvre la saison la plus récente des cinq grands championnats, sans export ni analyse IA. Pro ouvre toutes les saisons et compétitions de la base, les exports et les analyses IA. Le détail ligne à ligne est sur la page <a className="site-link" href="/pricing">Offres</a>.</>,
    },
    {
      q: 'Combien coûte l\'offre Pro ?',
      a: 'Les tarifs seront publiés à l\'ouverture commerciale. Aujourd\'hui, aucun paiement réel n\'est possible : la facturation ne fonctionne qu\'en mode d\'essai.',
    },
    {
      q: 'D\'où viennent les données ?',
      a: `De fournisseurs tiers de données football, préparées par notre chaîne de traitement. Une fonction qui dépend d'une source dont le droit de redistribution commerciale n'est pas confirmé reste fermée à toutes les offres${withheldSentence(ctx)}.`,
    },
    {
      q: 'Que se passe-t-il quand une valeur manque ?',
      a: 'Elle s\'affiche « – » ou « N/D », et un filtre ne la compte jamais comme une valeur : un joueur sans la donnée ne remplit pas une condition qui la borne.',
    },
    {
      q: 'L\'IA calcule-t-elle des scores ?',
      a: 'Non. Les chiffres viennent de la chaîne de traitement ; l\'IA rédige à partir de faits structurés qui lui sont remis, et sa réponse est contrôlée par le serveur.',
    },
    {
      q: 'Où sont gardés ma liste de suivi et mes rapports ?',
      a: 'Dans votre navigateur, séparés par compte. Ils ne sont pas synchronisés entre appareils.',
    },
    {
      q: 'Un score de Tessera est-il un verdict sur un joueur ?',
      a: 'Non. Percentiles, indices de rôle et projections sont des aides au scouting, avec leurs limites écrites. La vidéo et l\'observation restent la dernière étape.',
    },
  ];
}

/**
 * Questions fréquentes en <details> natifs. `searchable` (page Démarrer) : champ de recherche caché sans script,
 * révélé et branché par site.ts (components/site/faqFilter.ts) ; le décompte est annoncé dans une zone d'état.
 */
export const Faq: React.FC<{ ctx: SiteContext; headingId?: string; searchable?: boolean }> = ({ ctx, headingId = 'faq', searchable = false }) => {
  const items = faqItems(ctx);
  return (
    <>
      {searchable && (
        <div className="site-search" data-faq-search="" hidden>
          <label htmlFor="faq-recherche" className="site-search-label">Chercher dans les questions</label>
          <input id="faq-recherche" type="search" className="site-search-input" autoComplete="off" spellCheck={false} aria-describedby="faq-compte" />
          <p id="faq-compte" className="site-note" role="status" data-faq-count="" />
        </div>
      )}
      <div className="site-faq">
        {items.map((item, i) => (
          <details key={item.q} data-faq-item={searchable ? '' : undefined}>
            <summary id={`${headingId}-${i + 1}`}>
              <span>{item.q}</span>
              <Plus className="site-faq-sign w-4 h-4 shrink-0 text-ink-3" aria-hidden />
            </summary>
            <div className="site-text site-faq-answer">{item.a}</div>
          </details>
        ))}
      </div>
      {searchable && <p className="site-text mt-6" data-faq-empty="" hidden>Aucune question ne correspond. Essayez un autre mot, ou reprenez les étapes ci-dessus.</p>}
    </>
  );
};
