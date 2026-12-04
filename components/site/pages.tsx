/**
 * Tessera - pages publiques (rendu serveur)
 *
 * Règles de contenu (CLAUDE.md, brief de la phase 5D) : aucun client, témoignage, club partenaire, chiffre d'usage,
 * couverture chiffrée des données, précision de modèle ni certification. Ce qu'une offre comprend vient du
 * catalogue ; ce qui dépend de la configuration (inscriptions, contact, droits de données) vient du serveur.
 * Pages juridiques : structures à compléter, signalées « Projet », jamais indexées.
 */
import React from 'react';
import { BookOpenCheck, ClipboardList, FileText, GitCompareArrows, ListChecks, LockKeyhole, Network, Search, ShieldCheck, Sparkles, Table2, Users } from 'lucide-react';
import { PLANS, type CustomerFeatureId } from '../../server/entitlements/plans';
import type { SiteContext } from './context';
import { Faq, PlanCards, PlanTable, ProductProof, accessCta } from './sections';
import { Cta, SiteLayout } from './SiteLayout';
import { SITE_DESCRIPTOR, SITE_SIGNATURE, type SitePath, type SiteRoute } from './routes';

type Icon = React.FC<{ className?: string; 'aria-hidden'?: boolean }>;

/** Offres qui comprennent une fonction, d'après le catalogue ; « Pas encore ouvert » si le serveur la retient */
export function availability(feature: CustomerFeatureId, ctx: SiteContext): string {
  if (ctx.withheld.includes(feature)) return 'Pas encore ouvert aux offres';
  const free = PLANS.free.features[feature];
  const pro = PLANS.pro.features[feature];
  return free && pro ? 'Free et Pro' : pro ? 'Pro' : free ? 'Free' : 'Aucune offre';
}

const Section: React.FC<{ id: string; eyebrow?: string; title: string; intro?: React.ReactNode; children?: React.ReactNode }> = ({ id, eyebrow, title, intro, children }) => (
  <section className="site-section" aria-labelledby={`${id}-titre`}>
    <div className="site-wrap">
      {eyebrow && <p className="site-eyebrow mb-3">{eyebrow}</p>}
      <h2 id={`${id}-titre`} className="site-h2">{title}</h2>
      {intro && <p className="site-lead mt-4">{intro}</p>}
      {children && <div className="mt-10">{children}</div>}
    </div>
  </section>
);

const Card: React.FC<{ icon: Icon; title: string; tag?: string; children: React.ReactNode }> = ({ icon: I, title, tag, children }) => (
  <li className="rounded-lg border border-line bg-surface p-6">
    <I className="w-5 h-5 text-accent" aria-hidden />
    <h3 className="site-h3 mt-4">{title}</h3>
    {tag && <p className="site-note mt-1">{tag}</p>}
    <div className="site-text mt-3">{children}</div>
  </li>
);

// ============================================
// ACCUEIL
// ============================================

const HomePage: React.FC<{ ctx: SiteContext }> = ({ ctx }) => {
  const access = accessCta(ctx);
  return (
    <>
      {/* 1-2. Accroche et proposition de valeur */}
      <section aria-labelledby="accroche">
        <div className="site-wrap grid gap-12 py-14 lg:py-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-center">
          <div>
            <p className="site-eyebrow">Tessera</p>
            <h1 id="accroche" className="site-display mt-4">{SITE_DESCRIPTOR}.<span className="block text-ink-3">{SITE_SIGNATURE}</span></h1>
            <p className="site-lead mt-6">
              Repérer, comparer et documenter un joueur avec des chiffres qui disent d'où ils viennent : percentiles par rôle,
              profils similaires, analyse d'équipe, liste de suivi et rapports de scouting, au même endroit.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Cta href="/pricing" track="primary_cta">Voir les offres</Cta>
              <Cta href={access.href} variant="secondary" track={access.track}>{access.label}</Cta>
            </div>
          </div>
          {/* 3. Preuve produit (données fictives) */}
          <ProductProof />
        </div>
      </section>

      {/* 4. Trois gestes */}
      <Section id="gestes" eyebrow="Méthode de travail" title="Identifier, comparer, décider" intro="Tessera ne remplace pas un recruteur : il réduit le champ et rend chaque étape explicite.">
        <ol className="grid gap-4 md:grid-cols-3">
          {[
            { n: '1', t: 'Identifier', d: 'Filtrer la base joueurs par poste, compétition et conditions sur les statistiques ; le Chasseur de pépites applique un profil de rôle et ses contraintes, et dit pourquoi un joueur ressort.' },
            { n: '2', t: 'Comparer', d: 'Mettre jusqu\'à quatre joueurs côte à côte, ou chercher les profils dont la combinaison d\'actions ressemble à celle d\'un joueur, dans le même rôle.' },
            { n: '3', t: 'Décider', d: 'Garder les candidats dans la liste de suivi avec vos notes, puis rassembler les éléments dans un rapport de scouting exportable.' },
          ].map(s => (
            <li key={s.n} className="rounded-lg border border-line bg-surface p-6">
              <p className="site-eyebrow">Étape {s.n}</p>
              <h3 className="site-h3 mt-2">{s.t}</h3>
              <p className="site-text mt-3">{s.d}</p>
            </li>
          ))}
        </ol>
      </Section>

      {/* 5. Preuves et méthode */}
      <Section id="methode" eyebrow="Preuves" title="Des chiffres avec leur contexte" intro="Un percentile sans population ne dit rien. Tessera compare chaque joueur à ceux qui font le même travail.">
        <ul className="grid gap-4 md:grid-cols-2">
          <Card icon={Users} title="Une population définie">Chaque percentile classe un joueur parmi ceux du même rôle (neuf rôles, du gardien à l'attaquant de pointe) et du même niveau de compétition.</Card>
          <Card icon={Table2} title="Des petits temps de jeu tempérés">Les valeurs par 90 minutes sont rapprochées de la moyenne du rôle quand le temps de jeu est faible, pour qu'un bon match isolé ne fasse pas un profil.</Card>
          <Card icon={BookOpenCheck} title="L'absence reste visible">Une donnée manquante s'affiche « – » ou « N/D ». Elle n'est jamais remplacée par zéro, et un filtre ne la compte jamais comme une valeur.</Card>
          <Card icon={Sparkles} title="L'IA rédige, elle ne calcule pas">Les analyses IA partent de faits structurés calculés en amont ; le serveur contrôle leur sortie. Aucun score n'est inventé par le modèle.</Card>
        </ul>
      </Section>

      {/* 6. Fonctions */}
      <Section id="fonctions" eyebrow="Produit" title="Ce que vous faites dans Tessera">
        <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <Card icon={Search} title="Analyse" tag={availability('players.read', ctx)}>Base joueurs, fiches, cartes de tirs et de chaleur, analyse d'équipe et réseaux de passes.</Card>
          <Card icon={ClipboardList} title="Recrutement" tag={availability('recruitment.use', ctx)}>Comparer des candidats projetés au titulaire en place et aux besoins de l'équipe.</Card>
          <Card icon={ListChecks} title="Liste de suivi" tag={availability('watchlist.use', ctx)}>Les joueurs à revoir, avec vos notes, séparés par compte.</Card>
          <Card icon={FileText} title="Rapports" tag={availability('reports.dossier', ctx)}>Dossiers de scouting ; export PDF dans l'offre {availability('export.pdf', ctx)}.</Card>
        </ul>
        <p className="mt-6"><a className="site-link" href="/features">Toutes les fonctionnalités</a></p>
      </Section>

      {/* 7. Offres */}
      <Section id="offres" eyebrow="Offres" title="Free et Pro" intro="Ce que chaque offre comprend vient du catalogue que le serveur applique. Les tarifs seront publiés à l'ouverture commerciale.">
        <PlanCards ctx={ctx} />
        <p className="mt-6"><a className="site-link" href="/pricing">Comparatif détaillé</a></p>
      </Section>

      {/* 8. Confiance */}
      <Section id="confiance" eyebrow="Confiance" title="Sécurité, confidentialité, provenance">
        <ul className="grid gap-4 md:grid-cols-3">
          <Card icon={LockKeyhole} title="Accès contrôlé par le serveur">Aucune donnée football n'est envoyée avant la connexion. Ce que votre offre ne comprend pas n'est jamais remis au navigateur ; la session vit dans un cookie inaccessible aux scripts.</Card>
          <Card icon={ShieldCheck} title="Ni publicité, ni pistage">Aucun traceur publicitaire, aucun cookie de mesure d'audience. Les cookies servent à la connexion ; le navigateur garde aussi votre préférence de thème et, une fois connecté, votre liste de suivi et vos rapports.</Card>
          <Card icon={Network} title="Provenance des données">Les données viennent de fournisseurs tiers. Une fonction qui dépend d'une source dont le droit de redistribution commerciale n'est pas confirmé reste fermée à toutes les offres.</Card>
        </ul>
      </Section>

      {/* 9. Questions fréquentes */}
      <Section id="faq" eyebrow="Questions" title="Questions fréquentes">
        <Faq ctx={ctx} />
      </Section>

      {/* 10. Dernier appel */}
      <section className="site-section" aria-labelledby="fin-titre">
        <div className="site-wrap flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div>
            <h2 id="fin-titre" className="site-h2">{SITE_SIGNATURE}</h2>
            <p className="site-lead mt-3">Voir ce que comprend chaque offre, ou reprendre là où vous en étiez.</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Cta href="/pricing" track="primary_cta">Voir les offres</Cta>
            <Cta href={access.href} variant="secondary" track={access.track}>{access.label}</Cta>
          </div>
        </div>
      </section>
    </>
  );
};

// ============================================
// FONCTIONNALITÉS
// ============================================

const PageHead: React.FC<{ id: string; eyebrow: string; title: string; children?: React.ReactNode }> = ({ id, eyebrow, title, children }) => (
  <div className="site-wrap pt-14 pb-10 lg:pt-20">
    <p className="site-eyebrow">{eyebrow}</p>
    <h1 id={id} className="site-display mt-4">{title}</h1>
    {children && <div className="site-lead mt-6">{children}</div>}
  </div>
);

interface FeatureBlock { feature: CustomerFeatureId; icon: Icon; title: string; text: string }

export const FEATURE_BLOCKS: readonly FeatureBlock[] = [
  { feature: 'players.read', icon: Table2, title: 'Base joueurs et fiches', text: 'Tous les joueurs des saisons de votre offre dans un tableau triable, colonnes de statistiques au choix et filtres combinés. La fiche réunit les percentiles par rôle et niveau de compétition, le radar, les meilleurs rôles, les cartes de tirs et de chaleur.' },
  { feature: 'comparison.use', icon: GitCompareArrows, title: 'Comparaison', text: 'Jusqu\'à quatre joueurs côte à côte, radars superposés, sur les mêmes axes.' },
  { feature: 'similarity.use', icon: Users, title: 'Joueurs similaires', text: 'Un score de similarité calculé sur les percentiles, avec les composantes qui le portent, éventuellement limité au même poste.' },
  { feature: 'prospects.use', icon: Search, title: 'Chasseur de pépites', text: 'Un profil de rôle et ses critères, des contraintes d\'âge et de temps de jeu, l\'entonnoir de sélection et la décomposition de l\'indice de rôle : pourquoi ce joueur ressort.' },
  { feature: 'teams.analyze', icon: Network, title: 'Analyse d\'équipe', text: 'Le profil de style d\'une équipe et ses réseaux de passes, pour situer un joueur dans un collectif.' },
  { feature: 'watchlist.use', icon: ListChecks, title: 'Liste de suivi', text: 'Les joueurs à revoir avec vos notes, gardés dans votre navigateur et séparés par compte.' },
  { feature: 'reports.dossier', icon: FileText, title: 'Rapports de scouting', text: 'Un dossier par joueur, avec ses chiffres et vos observations ; export PDF au thème papier dans les offres qui comprennent l\'export PDF.' },
  { feature: 'ai.scout_report', icon: Sparkles, title: 'Rédaction par l\'IA', text: 'Rapport, comparaison commentée, assistant du Chasseur et analyse d\'adversaire, rédigés à partir de faits structurés et contrôlés par le serveur, dans la limite du quota de l\'offre.' },
  { feature: 'recruitment.use', icon: ClipboardList, title: 'Recrutement', text: 'Comparer des candidats projetés au titulaire en place, aux besoins de l\'équipe et à la complémentarité avec le partenaire de ligne.' },
];

const FeaturesPage: React.FC<{ ctx: SiteContext }> = ({ ctx }) => (
  <>
    <PageHead id="titre" eyebrow="Fonctionnalités" title="Mesurer, comparer, documenter">
      Chaque fonction ci-dessous existe dans l'application ; l'étiquette dit quelles offres la comprennent, d'après le catalogue appliqué par le serveur.
    </PageHead>
    <section className="site-section" aria-labelledby="fonctions-liste">
      <div className="site-wrap">
        <h2 id="fonctions-liste" className="sr-only">Fonctions de l'application</h2>
        <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {FEATURE_BLOCKS.map(b => <Card key={b.feature} icon={b.icon} title={b.title} tag={availability(b.feature, ctx)}>{b.text}</Card>)}
        </ul>
      </div>
    </section>
    <Section id="methode" eyebrow="Méthode" title="Ce que Tessera ne fait pas" intro="Un indice de rôle, une similarité ou une projection est une aide, avec ses limites. Aucun ne rend de verdict sur un joueur.">
      <ul className="site-text list-disc pl-5 space-y-2">
        <li>Aucune valeur absente n'est remplacée par zéro ou par une estimation.</li>
        <li>Le navigateur n'invente aucun chiffre : percentiles, indices et projections viennent de la chaîne de traitement.</li>
        <li>L'IA rédige ; elle ne calcule aucun score.</li>
      </ul>
      <div className="mt-8 flex flex-wrap gap-3">
        <Cta href="/pricing" track="primary_cta">Voir les offres</Cta>
        <Cta href="/help" variant="secondary">Démarrer</Cta>
      </div>
    </Section>
  </>
);

// ============================================
// OFFRES
// ============================================

const PricingPage: React.FC<{ ctx: SiteContext }> = ({ ctx }) => (
  <>
    <PageHead id="titre" eyebrow="Offres" title="Free et Pro">
      Ce tableau est produit à partir du catalogue que le serveur applique à chaque compte : il ne peut pas promettre une fonction que l'offre ne donne pas.
    </PageHead>
    <section className="site-section" aria-labelledby="cartes-titre">
      <div className="site-wrap">
        <h2 id="cartes-titre" className="sr-only">Résumé des offres</h2>
        <PlanCards ctx={ctx} />
        <p className="site-text mt-6">
          <strong className="text-ink font-semibold">Tarifs.</strong> Ils seront publiés à l'ouverture commerciale. Aujourd'hui, aucun paiement réel n'est possible : la facturation ne fonctionne qu'en mode d'essai.
          {!ctx.signUpOpen && ' Les inscriptions sont fermées pour le moment ; l\'accès est ouvert sur invitation.'}
        </p>
      </div>
    </section>
    <section className="site-section" aria-labelledby="detail-titre">
      <div className="site-wrap">
        <h2 id="detail-titre" className="site-h2">Comparatif détaillé</h2>
        <p className="site-text mt-3">« Pas encore ouvert » : fonction retenue pour toutes les offres tant que le droit de redistribution commerciale de sa source n'est pas confirmé.</p>
        <div className="mt-8"><PlanTable ctx={ctx} /></div>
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
    { t: 'Se connecter', d: <>Depuis la page <a className="site-link" href="/login">Se connecter</a>. En cas d'oubli, « Mot de passe oublié ? » envoie un lien à ouvrir lui aussi dans les minutes qui suivent.</> },
    { t: 'Premiers pas', d: 'Commencez par la Base joueurs : choisissez une compétition, filtrez par rôle et temps de jeu, ouvrez une fiche. Ajoutez un joueur à la liste de suivi, puis comparez-le à des profils similaires.' },
  ];
  return (
    <>
      <PageHead id="titre" eyebrow="Démarrer" title="Démarrer avec Tessera">De l'invitation à la première fiche joueur, en cinq étapes.</PageHead>
      <section className="site-section" aria-labelledby="etapes-titre">
        <div className="site-wrap">
          <h2 id="etapes-titre" className="site-h2">Étapes</h2>
          <ol className="mt-8 grid gap-4">
            {steps.map((s, i) => (
              <li key={s.t} className="grid gap-2 rounded-lg border border-line bg-surface p-6 md:grid-cols-[12rem_1fr]">
                <h3 className="site-h3"><span className="text-ink-3 tabular-nums">{i + 1}.</span> {s.t}</h3>
                <p className="site-text">{s.d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>
      <Section id="faq" eyebrow="Questions" title="Questions fréquentes"><Faq ctx={ctx} /></Section>
    </>
  );
};

// ============================================
// CONTACT (seulement avec une adresse configurée)
// ============================================

const ContactPage: React.FC<{ ctx: SiteContext }> = ({ ctx }) => (
  <>
    <PageHead id="titre" eyebrow="Contact" title="Écrire à l'équipe">Pour demander un accès ou poser une question sur Tessera.</PageHead>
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
      <PageHead id="titre" eyebrow="Projet" title={d.title}>{d.intro}</PageHead>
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
  return <SiteLayout route={route} ctx={ctx}><Content ctx={ctx} /></SiteLayout>;
};
