/**
 * Tessera - sections partagées des pages publiques
 *
 * - ProductProof : profil **fictif** (nom, compétition et valeurs inventés, signalés comme tels) dessiné avec les
 *   paliers de percentile de l'application. Aucune donnée réelle, aucune capture de l'application.
 * - PlanTable / PlanCards : comparatif généré depuis le catalogue (planComparison.ts), sans prix.
 * - Faq : réponses vérifiables dans le code et la documentation du dépôt ; rien sur la couverture chiffrée des
 *   données, la précision des modèles ou des clients.
 */
import React from 'react';
import { Check, Minus, Plus } from 'lucide-react';
import { PERCENTILE_TIERS, percentileTier } from '../../theme/percentile';
import { CUSTOMER_FEATURES, PLANS, type PlanId } from '../../server/entitlements/plans';
import type { SiteContext } from './context';
import { PUBLIC_PLANS, cellText, planComparison, planHighlights, type Cell } from './planComparison';
import { SIGN_IN_PATH, SIGN_UP_PATH } from './routes';
import { Cta } from './SiteLayout';

// ============================================
// PREUVE PRODUIT (profil fictif)
// ============================================

export interface ProofMetric { family: string; label: string; pct: number | null }

/** Profil d'exemple repris du modèle de page de la marque (brand/templates/web/landing-sections.html) */
export const PROOF_PROFILE = {
  name: 'Élian Marchetti',
  role: 'Milieu central',
  competition: 'Division A',
  season: '2025-26',
  population: 184,
  metrics: [
    { family: 'Progression', label: 'Passes progressives', pct: 91 },
    { family: 'Progression', label: 'Courses progressives', pct: 84 },
    { family: 'Création', label: 'Passes clés', pct: 77 },
    { family: 'Création', label: 'xG + xA par 90', pct: 66 },
    { family: 'Récupération', label: 'Ballons récupérés', pct: 72 },
    { family: 'Récupération', label: 'Pressions réussies', pct: 63 },
    { family: 'Récupération', label: 'Duels gagnés', pct: 58 },
    { family: 'Sécurité', label: 'Pertes évitées', pct: 34 },
    { family: 'Sécurité', label: 'Duels aériens', pct: null },
  ] as ProofMetric[],
};

export const ProductProof: React.FC = () => {
  const p = PROOF_PROFILE;
  return (
    <figure className="rounded-lg border border-line bg-surface p-5 sm:p-6" aria-labelledby="preuve-titre">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p id="preuve-titre" className="site-h3">{p.name}</p>
        <p className="site-note">{p.role} · {p.competition} · {p.season}</p>
      </div>
      <p className="site-note mt-1">Percentiles par 90 minutes parmi {p.population.toLocaleString('fr-FR')} milieux centraux de la même compétition et de la même saison.</p>
      <table className="mt-4 w-full text-[13px]">
        <caption className="sr-only">Percentiles du profil d'exemple, par famille d'actions</caption>
        <thead className="sr-only"><tr><th scope="col">Action</th><th scope="col">Percentile</th><th scope="col">Palier</th></tr></thead>
        <tbody>
          {p.metrics.map(m => {
            const tier = m.pct === null ? null : PERCENTILE_TIERS[percentileTier(m.pct)];
            return (
              <tr key={m.label} className="border-t border-line first:border-t-0">
                <th scope="row" className="py-2 pr-3 text-left font-normal text-ink-2">
                  <span className="block text-xs text-ink-3">{m.family}</span>{m.label}
                </th>
                <td className="py-2 w-[42%]">
                  {m.pct === null
                    ? <span className="text-ink-3">N/D <span className="sr-only">(donnée absente)</span></span>
                    : (
                      <span className="flex items-center gap-2">
                        <span className="h-2 flex-1 rounded-full bg-raised" aria-hidden="true">
                          <span className="block h-2 rounded-full" style={{ width: `${m.pct}%`, background: tier!.color }} />
                        </span>
                        <span className="w-9 text-right font-medium text-ink tabular-nums">P{m.pct}</span>
                      </span>
                    )}
                </td>
                <td className="py-2 pl-3 text-right text-ink-3 whitespace-nowrap">{tier ? tier.label : 'Absente'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <figcaption className="site-note mt-4">
        Profil fictif : nom, compétition et valeurs inventés pour l'exemple. Une valeur absente reste « N/D », jamais zéro.
      </figcaption>
    </figure>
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
        <li key={id} className="rounded-lg border border-line bg-surface p-6 flex flex-col">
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

/** « : c'est le cas aujourd'hui de Recrutement, Valeurs de marché et contrats » (libellés du catalogue), ou rien */
export function withheldSentence(ctx: SiteContext): string {
  if (ctx.withheld.length === 0) return '';
  const labels = ctx.withheld.map(f => `« ${CUSTOMER_FEATURES[f].label} »`);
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
      a: 'Elle s\'affiche « – » ou « N/D ». Elle n\'est jamais remplacée par zéro ni par une estimation.',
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

export const Faq: React.FC<{ ctx: SiteContext; headingId?: string }> = ({ ctx, headingId = 'faq' }) => (
  <div className="site-faq divide-y divide-line border-y border-line">
    {faqItems(ctx).map((item, i) => (
      <details key={item.q} className="group">
        <summary className="flex items-center justify-between gap-4 py-4 text-[16px] text-ink" id={`${headingId}-${i + 1}`}>
          <span>{item.q}</span>
          <Plus className="site-faq-sign w-4 h-4 shrink-0 text-ink-3" aria-hidden />
        </summary>
        <div className="site-text pb-5">{item.a}</div>
      </details>
    ))}
  </div>
);
