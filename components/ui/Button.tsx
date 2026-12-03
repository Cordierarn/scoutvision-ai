/**
 * Tessera - bouton
 *
 * Même rendu que les classes .sv-btn de styles/index.css (un lien stylé en bouton garde ces classes, voir
 * buttonClassName) ; le composant ajoute l'état de chargement et des valeurs sûres par défaut.
 *
 * - variant : `primary` (action principale de l'écran, une seule), `secondary`, `ghost`, `danger`.
 * - loading : indicateur et aria-busy ; le bouton reste focalisable mais n'agit plus (aria-disabled) et son libellé
 *   reste lisible. `loadingLabel` remplace le libellé pendant l'attente (le bouton s'élargit alors).
 * - disabled : attribut natif (hors de l'ordre de tabulation).
 * - type : `button` par défaut, pour ne pas soumettre un formulaire par accident.
 * - Bouton réduit à une icône : `aria-label` obligatoire.
 */
import React from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

// Noms écrits en entier : Tailwind ne garde dans la feuille de style que les classes qu'il lit telles quelles dans
// le code (une classe composée à l'exécution à partir du nom de la variante serait retirée du build).
const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: 'sv-btn-primary',
  secondary: 'sv-btn-secondary',
  ghost: 'sv-btn-ghost',
  danger: 'sv-btn-danger',
};

/** Classes d'un bouton, pour un lien ou un autre élément qui doit en avoir l'apparence */
export const buttonClassName = (variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', extra = '') =>
  ['sv-btn', VARIANT_CLASS[variant], size === 'sm' ? 'sv-btn-sm' : '', extra].filter(Boolean).join(' ');

export const Spinner: React.FC<{ className?: string; label?: string }> = ({ className = '', label }) => (
  <span className={`sv-spinner ${className}`} role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  loadingLabel?: string;
  icon?: React.ElementType;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({
  variant = 'secondary', size = 'md', loading = false, loadingLabel, icon: Icon, type = 'button', className = '', children, onClick, disabled, ...rest
}, ref) => (
  <button
    ref={ref}
    type={type}
    className={buttonClassName(variant, size, className)}
    disabled={disabled}
    aria-busy={loading || undefined}
    aria-disabled={loading || undefined}
    data-variant={variant}
    // En chargement, le bouton garde le focus (pas de saut vers BODY) mais ignore l'activation
    onClick={loading ? e => e.preventDefault() : onClick}
    {...rest}
  >
    {loading ? <Spinner /> : Icon ? <Icon className={size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4'} aria-hidden /> : null}
    {loading && loadingLabel ? loadingLabel : children}
  </button>
));
Button.displayName = 'Button';
