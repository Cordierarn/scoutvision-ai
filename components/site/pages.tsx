/**
 * Tessera - pages publiques (rendu serveur)
 *
 * Règles de contenu (CLAUDE.md, briefs des phases 5D et 5D-R) : aucun client, témoignage, club partenaire, chiffre
 * d'usage, couverture chiffrée des données, précision de modèle ni certification. Ce qu'une offre comprend vient du
 * catalogue ; ce qui dépend de la configuration (inscriptions, contact, droits de données) vient du serveur.
 * Pages juridiques : structures à compléter, signalées « Projet », jamais indexées.
 * Phase 5D-R : accueil dans home.tsx ; les autres pages partagent les primitives de primitives.tsx (ouverture
 * éditoriale, sections à couture, registre des fonctions), sans séquence de défilement.
 */
import React from 'react';
import { BookOpenCheck, ClipboardList, FileText, GitCompareArrows, ListChecks, Network, Search, Sparkles, Table2, Users } from 'lucide-react';
import type { CustomerFeatureId } from '../../server/entitlements/plans';
import type { SiteContext } from './context';
import { availability } from './availability';
import { HomePage } from './home';
import { Faq, PlanCards, PlanTable, withheldSentence } from './sections';
import { Cta, MarketingShell } from './SiteLayout';
import { EditorialHero, OfferTag, SectionTransition } from './primitives';
import type { SitePath, SiteRoute } from './routes';

export { availability };

type Icon = React.FC<{ className?: string; 'aria-hidden'?: boolean }>;

// ============================================
// FONCTIONNALITÉS
// ============================================

interface FeatureBlock { feature: CustomerFeatureId; icon: Icon; title: string; text: string }

export const FEATURE_BLOCKS: readonly FeatureBlock[] = [
  { feature: 'players.read', icon: Table2, title: 'Base joueurs et fiches', text: 'Tous les joueurs des saisons de votre offre dans un tableau triable, colonnes de statistiques au choix et filtres combinés. La fiche réunit les percentiles par poste et niveau de compétition, le radar, les meilleurs rôles, les cartes de tirs et de chaleur.' },
  { feature: 'comparison.use', icon: GitCompareArrows, title: 'Comparaison', text: 'Jusqu\'à quatre joueurs côte à côte, radars superposés, sur les mêmes axes.' },
  { feature: 'similarity.use', icon: Users, title: 'Joueurs similaires', text: 'Un score de similarité calculé sur les percentiles, avec les composantes qui le portent, éventuellement limité au même poste.' },
  { feature: 'prospects.use', icon: Search, title: 'Chasseur de pépites', text: 'Un profil de rôle et ses critères, des contraintes d\'âge et de temps de jeu, l\'entonnoir de sélection et la décomposition de l\'indice de rôle : pourquoi ce joueur ressort.' },
  { feature: 'teams.analyze', icon: Network, title: 'Analyse d\'équipe', text: 'Le profil de style d\'une équipe et ses réseaux de passes, pour situer un joueur dans un collectif.' },
  { feature: 'watchlist.use', icon: ListChecks, title: 'Liste de suivi', text: 'Les joueurs à revoir avec vos notes, gardés dans votre navigateur et séparés par compte.' },
  { feature: 'reports.dossier', icon: FileText, title: 'Rapports de scouting', text: 'Un dossier par joueur, avec ses chiffres et vos observations ; export PDF au thème papier dans les offres qui comprennent l\'export PDF.' },
  { feature: 'ai.scout_report', icon: Sparkles, title: 'Rédaction par l\'IA', text: 'Rapport, comparaison commentée, assistant du Chasseur et analyse d\'adversaire, rédigés à partir de faits structurés et contrôlés par le serveur, dans la limite du quota de l\'offre.' },
  { feature: 'recruitment.use', icon: ClipboardList, title: 'Recrutement', text: 'Comparer des candidats projetés au titulaire en place, aux besoins de l\'équipe et à la complémentarité avec le partenaire de ligne.' },
];

/** Étapes du travail de recrutement : chaque fonction de FEATURE_BLOCKS y figure une fois (test) */
export const FEATURE_STAGES: { stage: string; features: CustomerFeatureId[] }[] = [
  { stage: 'Repérer', features: ['players.read', 'prospects.use'] },
  { stage: 'Comparer', features: ['comparison.use', 'similarity.use'] },
  { stage: 'Situer', features: ['teams.analyze'] },
  { stage: 'Suivre et documenter', features: ['watchlist.use', 'reports.dossier'] },
  { stage: 'Rédiger', features: ['ai.scout_report'] },
  { stage: 'Recruter', features: ['recruitment.use'] },
];

const FeatureEntry: React.FC<{ block: FeatureBlock; ctx: SiteContext }> = ({ block: b, ctx }) => (
  <li className="site-feature">
    <div className="site-feature-head">
      <h3 className="site-h3"><b.icon className="site-icon" aria-hidden />{b.title}</h3>
      <OfferTag text={availability(b.feature, ctx)} />
    </div>
    <p className="site-text">{b.text}</p>
  </li>
);

const FeaturesPage: React.FC<{ ctx: SiteContext }> = ({ ctx }) => (
  <>
    <EditorialHero id="titre" eyebrow="Fonctionnalités" title="Mesurer, comparer, documenter"
      lead="Chaque fonction ci-dessous existe dans l'application ; l'étiquette dit quelles offres la comprennent, d'après le catalogue appliqué par le serveur." />
    <section className="site-section site-features-list" aria-labelledby="fonctions-liste">
      <div className="site-wrap">
        <h2 id="fonctions-liste" className="sr-only">Fonctions de l'application</h2>
        <ol className="site-stages">
          {FEATURE_STAGES.map((g, i) => (
            <li key={g.stage} className="site-stage">
              <p className="site-eyebrow site-stage-label"><span className="site-index">{String(i + 1).padStart(2, '0')}</span>{g.stage}</p>
              <ul className="site-stage-features">
                {g.features.map(f => <FeatureEntry key={f} block={FEATURE_BLOCKS.find(b => b.feature === f)!} ctx={ctx} />)}
              </ul>
            </li>
          ))}
        </ol>
      </div>
    </section>
    <SectionTransition id="methode" eyebrow="Méthode" title="Ce que Tessera ne fait pas" layout="split"
      intro="Un indice de rôle, une similarité ou une projection est une aide, avec ses limites. Aucun ne rend de verdict sur un joueur.">
      <ul className="site-limits">
        <li><BookOpenCheck className="site-icon" aria-hidden /><span>Il ne remplace pas l'observation : des dimensions du jeu comme le comportement à la perte ou l'orientation avant réception ne sont pas mesurées par les données ; le scout les note dans son rapport.</span></li>
        <li><BookOpenCheck className="site-icon" aria-hidden /><span>Une valeur absente ne remplit jamais une condition de filtre ; elle s'affiche « – » ou « N/D ».</span></li>
        <li><BookOpenCheck className="site-icon" aria-hidden /><span>L'IA rédige à partir de faits structurés ; elle ne calcule aucun score.</span></li>
        {ctx.withheld.length > 0 && <li><BookOpenCheck className="site-icon" aria-hidden /><span>Une fonction que le catalogue des offres rattache à une source dont le droit de redistribution commerciale n'est pas confirmé reste fermée à toutes les offres{withheldSentence(ctx)}.</span></li>}
      </ul>
      <div className="site-actions mt-8">
        <Cta href="/pricing" track="primary_cta">Voir les offres</Cta>
        <Cta href="/help" variant="secondary">Démarrer</Cta>
      </div>
    </SectionTransition>
  </>
);

// ============================================
// OFFRES
// ============================================

const PricingPage: React.FC<{ ctx: SiteContext }> = ({ ctx }) => (
  <>
    <EditorialHero id="titre" eyebrow="Offres" title="Free et Pro"
      lead="Ce tableau est produit à partir du catalogue que le serveur applique à chaque compte : il ne peut pas promettre une fonction que l'offre ne donne pas." />
    <section className="site-section" aria-labelledby="cartes-titre">
      <div className="site-wrap">
        <h2 id="cartes-titre" className="sr-only">Résumé des offres</h2>
        <PlanCards ctx={ctx} />
        <p className="site-text site-pricing-note">
          <strong className="text-ink font-semibold">Tarifs.</strong> Ils seront publiés à l'ouverture commerciale. Aujourd'hui, aucun paiement réel n'est possible : la facturation ne fonctionne qu'en mode d'essai.
          {!ctx.signUpOpen && ' Les inscriptions sont fermées pour le moment ; l\'accès est ouvert sur invitation.'}
        </p>
      </div>
    </section>
    <section className="site-section" aria-labelledby="detail-titre">
      <div className="site-wrap">
        <header className="site-sec-head">
          <h2 id="detail-titre" className="site-h2">Comparatif détaillé</h2>
          <p className="site-text">« Pas encore ouvert » : fonction retenue pour toutes les offres tant que le droit de redistribution commerciale de sa source n'est pas confirmé.</p>
        </header>
        <div className="site-sec-body"><PlanTable ctx={ctx} /></div>
      </div>
    </section>
  </>
);

// ============================================
// DÉMARRER
// ============================================

const HelpPage: React.FC<{ ctx: SiteContext }> = ({ ctx }) => {
  const steps: { t: string; d: React.ReactNode }[] = [
    {
      t: 'Obtenir un accès',
      d: ctx.signUpOpen
        ? <>Créez un compte depuis la page <a className="site-link" href="/compte/inscription">Créer un compte</a>.</>
        : <>Les inscriptions sont fermées pour le moment : l'accès est ouvert sur invitation{ctx.contactEmail ? <> (<a className="site-link" href="/contact">contact</a>)</> : null}.</>,
    },
    { t: 'Confirmer votre adresse', d: 'Ouvrez le lien de l\'e-mail de confirmation dans les minutes qui suivent son envoi. Ouvert plus tard, il confirme l\'adresse et vous invite à vous connecter.' },
    { t: 'Attendre la validation', d: 'L\'accès aux données football est ouvert une fois le compte validé par l\'équipe. En attendant, la page de votre compte reste disponible.' },
    { t: 'Se connecter', d: <>Depuis la page <a className="site-link" href="/login">Se connecter</a>. En cas d'oubli, « Mot de passe oublié ? » envoie un lien à ouvrir lui aussi dans les minutes qui suivent.</> },
    { t: 'Premiers pas', d: 'Commencez par la Base joueurs : choisissez une compétition, filtrez par rôle et temps de jeu, ouvrez une fiche. Ajoutez un joueur à la liste de suivi, puis comparez-le à des profils similaires.' },
  ];
  return (
    <>
      <EditorialHero id="titre" eyebrow="Démarrer" title="Démarrer avec Tessera" lead="De l'invitation à la première fiche joueur, en cinq étapes.">
        <nav aria-label="Sur cette page" className="site-toc">
          <p className="site-eyebrow">Sur cette page</p>
          <ul>
            <li><a className="site-link" href="#etapes-titre">Étapes</a></li>
            <li><a className="site-link" href="#faq-titre">Questions fréquentes</a></li>
          </ul>
        </nav>
      </EditorialHero>
      <section className="site-section" aria-labelledby="etapes-titre">
        <div className="site-wrap">
          <h2 id="etapes-titre" className="site-h2">Étapes</h2>
          <ol className="site-steps">
            {steps.map((s, i) => (
              <li key={s.t} className="site-step">
                <p className="site-step-index tabular-nums" aria-hidden="true">{String(i + 1).padStart(2, '0')}</p>
                <h3 className="site-h3"><span className="sr-only">{i + 1}. </span>{s.t}</h3>
                <p className="site-text">{s.d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>
      <SectionTransition id="faq" eyebrow="Questions" title="Questions fréquentes" intro="Accès, offres, données, IA : les réponses tirées du fonctionnement réel du service.">
        <Faq ctx={ctx} searchable />
      </SectionTransition>
    </>
  );
};

// ============================================
// CONTACT (seulement avec une adresse configurée)
// ============================================

const ContactPage: React.FC<{ ctx: SiteContext }> = ({ ctx }) => (
  <>
    <EditorialHero id="titre" eyebrow="Contact" title="Écrire à l'équipe" lead="Pour demander un accès ou poser une question sur Tessera." />
    <section className="site-section" aria-label="Adresse de contact">
      <div className="site-wrap">
        <p className="site-lead">
          <a className="site-link" href={`mailto:${ctx.contactEmail}`} data-track="contact_email">{ctx.contactEmail}</a>
        </p>
        <p className="site-text mt-4">
          Votre adresse e-mail et votre message servent uniquement à vous répondre. N'y joignez pas de données personnelles de joueurs ni de documents confidentiels.
        </p>
      </div>
    </section>
  </>
);

// ============================================
// PAGES JURIDIQUES (projets)
// ============================================

interface DraftSection { title: string; items: string[] }

export const LEGAL_DRAFTS: Record<'/legal' | '/privacy' | '/terms', { title: string; intro: string; sections: DraftSection[] }> = {
  '/legal': {
    title: 'Mentions légales',
    intro: 'Informations sur l\'éditeur et l\'hébergeur du service.',
    sections: [
      { title: 'Éditeur', items: ['À compléter : nom ou raison sociale, forme juridique, capital, adresse du siège.', 'À compléter : numéro d\'immatriculation (RCS ou SIREN), numéro de TVA intracommunautaire.', 'À compléter : directeur ou directrice de la publication, adresse de contact.'] },
      { title: 'Hébergement', items: ['À compléter : nom, adresse et téléphone de l\'hébergeur de l\'application.', 'À compléter : prestataires techniques à mentionner (base de données et authentification, paiement).'] },
      { title: 'Propriété intellectuelle', items: ['À compléter : titulaire de la marque et du logo Tessera (disponibilité de la marque non vérifiée à ce jour).', 'À compléter : régime des données football et des contenus produits par le service.'] },
      { title: 'Contact', items: ['À compléter : adresse de contact surveillée (publiée seulement une fois TESSERA_CONTACT_EMAIL renseignée).'] },
    ],
  },
  '/privacy': {
    title: 'Politique de confidentialité',
    intro: 'Données personnelles traitées par Tessera, pourquoi, combien de temps et avec quels droits.',
    sections: [
      { title: 'Responsable du traitement', items: ['À compléter : identité et coordonnées du responsable du traitement ; délégué à la protection des données s\'il y en a un.'] },
      { title: 'Données traitées (d\'après le service tel qu\'il existe)', items: ['Compte : adresse e-mail, nom affiché facultatif, statut du compte, offre.', 'Session : cookies de session strictement nécessaires (HttpOnly) ; aucun cookie de mesure d\'audience ni de publicité.', 'Navigateur : préférence de thème ; liste de suivi et rapports de scouting gardés localement, par compte.', 'Abonnement : identifiants Stripe et état de l\'abonnement, si la facturation est activée (mode d\'essai seulement aujourd\'hui).', 'Journal des erreurs : rapports techniques, si le suivi des erreurs est activé.'] },
      { title: 'Finalités et bases légales', items: ['À compléter et valider : fourniture du service (contrat), sécurité (intérêt légitime), facturation (contrat, obligation légale).'] },
      { title: 'Destinataires et sous-traitants', items: ['À compléter et valider : hébergement, authentification, paiement, fournisseurs d\'IA (qui reçoivent des faits football structurés), suivi des erreurs ; pays de traitement et garanties des transferts hors de l\'Union européenne.'] },
      { title: 'Durées de conservation', items: ['À compléter : compte, journaux, données de facturation.'] },
      { title: 'Vos droits', items: ['À compléter : accès, rectification, effacement, limitation, opposition, portabilité ; adresse d\'exercice ; réclamation auprès de la CNIL.'] },
      { title: 'Cookies et traceurs', items: ['Aujourd\'hui : cookies strictement nécessaires au fonctionnement (session, sécurité), sans consentement requis ; aucune mesure d\'audience active.', 'À compléter et valider : toute mesure d\'audience future (outil, finalité, exemption ou recueil du consentement) avant son activation.'] },
      { title: 'Sous-traitants et accords', items: ['À compléter et valider : liste des sous-traitants, accords de sous-traitance signés, pays de traitement et garanties des transferts.'] },
    ],
  },
  '/terms': {
    title: 'Conditions d\'utilisation',
    intro: 'Règles d\'accès et d\'usage du service.',
    sections: [
      { title: 'Objet et accès', items: ['À compléter : description du service, conditions d\'ouverture et de validation d\'un compte.'] },
      { title: 'Offres', items: ['À compléter : contenu des offres Free et Pro (le comparatif public est tiré du catalogue appliqué par le serveur), tarifs, durée, résiliation.'] },
      { title: 'Usage des données et des contenus', items: ['À compléter : usage autorisé des données affichées et des exports ; interdiction d\'extraction massive et de revente.'] },
      { title: 'Limites', items: ['Les percentiles, indices de rôle et projections sont des aides au scouting avec leurs limites ; aucun ne constitue un verdict sur un joueur.', 'À compléter : disponibilité du service, responsabilité, droit applicable et juridiction.'] },
      { title: 'Conditions de vente de l\'offre Pro', items: ['À compléter : prix TTC pour les particuliers (HT pour les professionnels le cas échéant), durée, renouvellement, moyens de paiement.', 'À compléter : droit de rétractation de quatorze jours et conditions de renonciation pour un service fourni immédiatement.', 'À compléter : résiliation en ligne, remboursements, factures.'] },
      { title: 'Médiation de la consommation', items: ['À compléter : nom et coordonnées du médiateur de la consommation auquel tout client particulier peut recourir gratuitement.'] },
    ],
  },
};

const LegalPage: React.FC<{ path: '/legal' | '/privacy' | '/terms' }> = ({ path }) => {
  const d = LEGAL_DRAFTS[path];
  return (
    <>
      <EditorialHero id="titre" eyebrow="Projet" title={d.title} lead={d.intro} />
      <div className="site-wrap pb-16">
        {d.sections.map(s => (
          <section key={s.title} className="border-t border-line py-8" aria-labelledby={`${s.title}-t`.replace(/\W+/g, '-')}>
            <h2 id={`${s.title}-t`.replace(/\W+/g, '-')} className="site-h3">{s.title}</h2>
            <ul className="site-text mt-3 list-disc pl-5 space-y-2">{s.items.map(i => <li key={i}>{i}</li>)}</ul>
          </section>
        ))}
      </div>
    </>
  );
};

// ============================================
// AIGUILLAGE
// ============================================

const CONTENT: Record<SitePath, React.FC<{ ctx: SiteContext }>> = {
  '/': HomePage,
  '/features': FeaturesPage,
  '/pricing': PricingPage,
  '/help': HelpPage,
  '/contact': ContactPage,
  '/legal': () => <LegalPage path="/legal" />,
  '/privacy': () => <LegalPage path="/privacy" />,
  '/terms': () => <LegalPage path="/terms" />,
};

export const SitePage: React.FC<{ route: SiteRoute; ctx: SiteContext }> = ({ route, ctx }) => {
  const Content = CONTENT[route.path];
  return <MarketingShell route={route} ctx={ctx}><Content ctx={ctx} /></MarketingShell>;
};
