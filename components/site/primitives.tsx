/**
 * Tessera - primitives des pages publiques (phase 5D-R, direction « Evidence Assembly Room »)
 *
 * Un seul langage pour l'accueil, les fonctionnalités, les offres et l'aide, bâti sur les jetons de marque
 * (styles/site.css) : aucune couleur, aucune durée ni courbe écrite ici. Rendu par le serveur
 * (renderToStaticMarkup) : aucun état React, aucun effet.
 *
 * Contrat du mouvement (MotionBoundary, ReducedMotionFallback) :
 * - le balisage rendu est l'état final, complet et lisible : sans script, sans « scroll timeline » ou en mouvement
 *   réduit, rien ne bouge et rien ne manque ;
 * - animations et élément collé forment une couche CSS qui ne s'applique que dans une zone `data-motion`
 *   (MotionBoundary, dossier d'accueil, ScrollNarrative ; vérifié par components/site/marketing.test.tsx), seulement
 *   sous `@media (prefers-reduced-motion: no-preference)` (et `@supports (animation-timeline: view())` pour ce qui
 *   suit le défilement) ; elle ne déplace que `transform`, jamais la mise en page, et ne fait jamais disparaître un
 *   chiffre ; les transitions courtes (couleurs des boutons, signe de la FAQ) sont déclarées à part et supprimées en
 *   mouvement réduit (styles/site.css) ;
 * - ReducedMotionFallback n'est donc pas un composant : la version sans mouvement est ce balisage même, dans le
 *   même ordre, avec les mêmes liens (test : components/site/marketing.test.tsx). Une copie séparée du contenu
 *   doublerait la lecture des lecteurs d'écran.
 *
 * Cuivre (brand/DESIGN.md) : marque, action principale, sélection. Ici : appel à l'action, page courante, tuile ou
 * candidat sélectionné, pièce en cours du dossier. Jamais une performance ; les repères numérotés des notes restent
 * en filet neutre.
 */
import React from 'react';

/**
 * Nombres au format fr-FR avec l'espace insécable U+00A0 comme séparateur de milliers. Intl écrit une espace fine
 * (U+202F), absente du sous-ensemble Latin-1 des polices (styles/fonts.css) : elle ferait charger deux fichiers de
 * plus (≈ 20 Ko) après le premier affichage, et recomposer le texte déjà peint.
 */
export function siteNumberFormat(options?: Intl.NumberFormatOptions): { format: (n: number) => string } {
  const f = new Intl.NumberFormat('fr-FR', options);
  return { format: (n: number) => f.format(n).replace(/\u202f/g, '\u00a0') };
}

/** Familles de mouvement de styles/site.css (rien d'autre n'est animé) */
export type MotionKind = 'assemble' | 'narrative';

/** Enveloppe qui autorise une famille de mouvement sur son contenu ; hors d'une zone `data-motion`, rien n'est animé */
export const MotionBoundary: React.FC<{ motion: MotionKind; className?: string; children: React.ReactNode }> = ({ motion, className, children }) => (
  <div data-motion={motion} className={className}>{children}</div>
);

/**
 * Variables CSS d'une pièce qui s'assemble : rang (décalage) et provenance (translation de départ, en multiples de
 * --site-motion-offset). Une pièce venue du haut ne descend que d'une demi-distance : son libellé est au-dessus
 * d'elle, à 6 px, et ne doit jamais être recouvert, même au départ (seconde relecture : « Progression 17 % » barré).
 */
export function assembleVars(order: number, from: 'left' | 'right' | 'up' | 'down' = 'up'): React.CSSProperties {
  const offset = { left: ['-1', '0'], right: ['1', '0'], up: ['0', '-0.5'], down: ['0', '0.5'] }[from];
  return { '--fi': order, '--fx': offset[0], '--fy': offset[1] } as React.CSSProperties;
}

/** Fond d'une bande de page : toile ou surface (échelle des surfaces de la marque, pas d'ombre) */
export const ThemeSurface: React.FC<{ tone?: 'canvas' | 'surface'; className?: string; children: React.ReactNode }> = ({ tone = 'canvas', className = '', children }) => (
  <div className={`site-tone-${tone} ${className}`}>{children}</div>
);

/** Section de page : couture en haut (filet), repère, titre, introduction, contenu */
export const SectionTransition: React.FC<{
  id: string;
  index?: string;
  eyebrow?: string;
  title: React.ReactNode;
  intro?: React.ReactNode;
  tone?: 'canvas' | 'surface';
  /** split : titre à gauche, contenu à droite à partir de 1 024 px */
  layout?: 'stack' | 'split';
  children?: React.ReactNode;
}> = ({ id, index, eyebrow, title, intro, tone = 'canvas', layout = 'stack', children }) => (
  <section className={`site-section site-tone-${tone}`} aria-labelledby={`${id}-titre`}>
    <div className={`site-wrap ${layout === 'split' ? 'site-split' : ''}`}>
      <header className="site-sec-head">
        {(index || eyebrow) && (
          <p className="site-eyebrow">{index && <span className="site-index">{index}</span>}{eyebrow}</p>
        )}
        <h2 id={`${id}-titre`} className="site-h2">{title}</h2>
        {intro && <p className="site-lead">{intro}</p>}
      </header>
      {children && <div className="site-sec-body">{children}</div>}
    </div>
  </section>
);

/** Ouverture de page : accroche éditoriale ; sur l'accueil, avec la figure du dossier à côté */
export const EditorialHero: React.FC<{
  id: string;
  eyebrow: React.ReactNode;
  title: React.ReactNode;
  lead?: React.ReactNode;
  actions?: React.ReactNode;
  figure?: React.ReactNode;
  children?: React.ReactNode;
}> = ({ id, eyebrow, title, lead, actions, figure, children }) => {
  const body = (
    <div className="site-hero-text">
      <p className="site-eyebrow">{eyebrow}</p>
      <h1 id={id} className="site-display">{title}</h1>
      {lead && <div className="site-lead site-hero-lead">{lead}</div>}
      {children}
      {actions && <div className="site-actions">{actions}</div>}
    </div>
  );
  return figure ? (
    <section className="site-hero site-hero-home" aria-labelledby={id}>
      <div className="site-wrap site-hero-grid">
        {body}
        <div className="site-hero-figure">{figure}</div>
      </div>
    </section>
  ) : (
    <div className="site-hero">
      <div className="site-wrap">{body}</div>
    </div>
  );
};

/** Pièce d'un dossier : nature (mesure, population, fiabilité, observation, source), contenu, état */
export const EvidenceFragment: React.FC<{
  kind: string;
  children: React.ReactNode;
  /** Donnée absente : contour pointillé et « N/D » écrit dans le contenu */
  missing?: boolean;
  selected?: boolean;
  order?: number;
  /** Provenance : de côté pour deux pièces par rangée (la largeur des colonnes est dans styles/site.css) */
  from?: 'left' | 'right' | 'up';
  className?: string;
}> = ({ kind, children, missing, selected, order = 0, from = 'up', className = '' }) => (
  <li className={`site-frag ${className}`} data-missing={missing || undefined} data-selected={selected || undefined}
    data-from={from} style={{ '--fi': order } as React.CSSProperties}>
    <p className="site-frag-kind">{kind}</p>
    <div className="site-frag-body">{children}</div>
  </li>
);

/** Cadre de preuve : titre, mention « fictif » visible, contenu, légende (population, période, limites) */
export const ProofFrame: React.FC<{
  id: string;
  title: React.ReactNode;
  meta?: React.ReactNode;
  flag?: string;
  caption: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}> = ({ id, title, meta, flag, caption, className = '', children }) => (
  <figure className={`site-proof ${className}`} aria-labelledby={id}>
    <div className="site-proof-head">
      <p id={id} className="site-proof-title">{title}</p>
      {flag && <p className="site-flag">{flag}</p>}
    </div>
    {meta && <p className="site-note site-proof-meta">{meta}</p>}
    <div className="site-proof-body">{children}</div>
    <figcaption className="site-note site-proof-caption">{caption}</figcaption>
  </figure>
);

/** Repère numéroté qui relie une note de marge à la valeur qu'elle commente (filet neutre : ni sélection ni action) */
export const AnnotationMark: React.FC<{ n: number }> = ({ n }) => <span className="site-annot-mark" aria-hidden="true">{n}</span>;

/** Note de marge d'un chiffre ; à placer dans un <dl className="site-annots"> */
export const MetricAnnotation: React.FC<{ n: number; term: string; children: React.ReactNode }> = ({ n, term, children }) => (
  <div className="site-annot">
    <dt className="site-annot-term"><AnnotationMark n={n} />{term}</dt>
    <dd className="site-text">{children}</dd>
  </div>
);

export interface NarrativeStep { key: string; title: string; text: React.ReactNode; figure: React.ReactNode; note?: React.ReactNode }

/**
 * Séquence de défilement (une seule par page) : chaque étape garde son texte puis sa figure, dans l'ordre du DOM.
 * À partir de 1 024 × 720 px et sans préférence de mouvement réduit : la figure entre par une translation liée au
 * défilement, puis le texte de l'étape reste collé pendant que la figure, plus haute, défile ; la tuile du fil de la
 * figure s'allume quand le texte se colle (styles/site.css). Ailleurs : étapes verticales, statiques.
 */
export const ScrollNarrative: React.FC<{ steps: NarrativeStep[]; label: string }> = ({ steps, label }) => (
  <ol className="site-narr" data-motion="narrative" aria-label={label}>
    {steps.map((s, i) => (
      <li key={s.key} className="site-narr-step">
        <div className="site-narr-text">
          {/* Pas d'index à deux chiffres : il imitait la numérotation des sections (« 02 », puis « 01 | Étape 1 sur 5 ») */}
          <p className="site-eyebrow">Étape {i + 1} sur {steps.length}</p>
          <h3 className="site-h3 site-narr-title">{s.title}</h3>
          <div className="site-text site-narr-copy">{s.text}</div>
          {s.note && <div className="site-note site-narr-note">{s.note}</div>}
        </div>
        <div className="site-narr-fig">{s.figure}</div>
      </li>
    ))}
  </ol>
);

/** Fil d'un dossier en cinq pièces : faites, en cours (cuivre), à venir (pointillé) ; texte écrit à côté */
export const DossierProgress: React.FC<{ steps: string[]; current: number }> = ({ steps, current }) => (
  <div className="site-progress">
    <ol className="site-progress-tiles" aria-hidden="true">
      {steps.map((s, i) => <li key={s} data-state={i < current ? 'done' : i === current ? 'current' : 'todo'} />)}
    </ol>
    <p className="site-note">Pièce {current + 1} sur {steps.length} : {steps[current]}</p>
  </div>
);

/** Aperçu d'un module de l'application, reconstitué en HTML avec des données fictives (jamais une capture) */
export const ProductViewport: React.FC<{
  id: string;
  path: string;
  module: string;
  flag?: string;
  caption?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}> = ({ id, path, module, flag = 'Aperçu reconstitué · données fictives', caption, className = '', children }) => (
  <figure className={`site-viewport ${className}`} aria-labelledby={id}>
    <div className="site-viewport-bar">
      <p id={id} className="site-viewport-title"><span className="site-viewport-path">{path} › </span>{module}</p>
      <p className="site-flag">{flag}</p>
    </div>
    <div className="site-viewport-body">{children}</div>
    {caption && <figcaption className="site-note site-viewport-caption">{caption}</figcaption>}
  </figure>
);

/** Étiquette d'offre (texte tiré du catalogue par availability) ; « Pas encore ouvert » en pointillé */
export const OfferTag: React.FC<{ text: string }> = ({ text }) => (
  <span className="site-tag" data-withheld={text.startsWith('Pas encore') || undefined}>{text}</span>
);

/** Libellé et son étiquette d'offre, jamais séparés par un retour à la ligne : le couple passe à la ligne entier, et
 * l'étiquette ne descend sous son libellé que si le couple ne tient pas sur une ligne. Dans une note, le couple garde
 * 3 px au-dessus et au-dessous : l'étiquette (22 px) est plus haute que la ligne et touchait celle du dessus */
export const OfferPair: React.FC<{ label: React.ReactNode; text: string }> = ({ label, text }) => (
  <span className="site-offer"><span>{label}</span><OfferTag text={text} /></span>
);
