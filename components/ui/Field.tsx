/**
 * Tessera - champ de formulaire : libellé, aide, saisie, erreur sous le champ
 *
 * Sources adaptées (MIT) :
 * - shadcn/ui, `apps/v4/registry/bases/radix/ui/field.tsx` : la découpe libellé / description / erreur d'un champ
 *   (`FieldLabel`, `FieldDescription`, `FieldError`) et `input.tsx`. Le thème shadcn n'est pas repris : `.sv-input`
 *   et les jetons Tessera.
 * - ui-pattern-atlas, `patterns/inline-validation/TextField.tsx` : aide et erreur reliées au champ par
 *   `aria-describedby`, erreur marquée par un signe et pas seulement par la couleur ; `patterns/password-field` :
 *   bouton afficher / masquer à l'état `aria-pressed`.
 *
 * - `error` : message sous le champ ; le champ est alors `aria-invalid` et décrit par ce message.
 * - `invalid` + `describedBy` : erreur portée par un message du formulaire (identifiants refusés par le serveur) ;
 *   le champ est marqué invalide et décrit par ce message, sans le répéter sous chaque champ.
 * - Zone d'erreur toujours présente (`aria-live="polite"`) : un message qui apparaît ou change pendant la saisie est
 *   annoncé sans déplacer le focus.
 * - Les autres attributs vont à `<input>` : le composant reçoit tels quels `ref`, `name`, `onChange` et `onBlur` d'un
 *   gestionnaire de formulaire.
 */
import React, { useState } from 'react';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';

export interface FieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id'> {
  id: string;
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: string | null;
  invalid?: boolean;
  describedBy?: string;
}

const LABEL = 'block text-[13px] text-ink-2 mb-1.5';

const describe = (id: string, { hint, error, describedBy }: Pick<FieldProps, 'hint' | 'error' | 'describedBy'>) =>
  [hint ? `${id}-aide` : null, error ? `${id}-erreur` : null, describedBy ?? null].filter(Boolean).join(' ') || undefined;

const Hint: React.FC<{ id: string; children: React.ReactNode }> = ({ id, children }) => (
  <p id={`${id}-aide`} className="mt-1.5 text-xs leading-relaxed text-ink-3">{children}</p>
);

/** Erreur d'un champ : signe et texte ; la zone reste dans la page pour être annoncée quand le message arrive */
export const FieldError: React.FC<{ id: string; error?: string | null }> = ({ id, error }) => (
  <div aria-live="polite" data-field-error="">
    {error && (
      <p id={`${id}-erreur`} className="mt-1.5 flex items-start gap-1.5 text-xs leading-relaxed text-neg">
        <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden />
        <span>{error}</span>
      </p>
    )}
  </div>
);

export const TextField = React.forwardRef<HTMLInputElement, FieldProps>(({ id, label, hint, error, invalid, describedBy, className = '', ...input }, ref) => (
  <div data-field="">
    <label htmlFor={id} className={LABEL}>{label}</label>
    <input ref={ref} id={id} aria-invalid={error || invalid ? true : undefined} aria-describedby={describe(id, { hint, error, describedBy })}
      className={`sv-input h-10 text-[15px] ${className}`} {...input} />
    {hint && <Hint id={id}>{hint}</Hint>}
    <FieldError id={id} error={error} />
  </div>
));
TextField.displayName = 'TextField';

/** Mot de passe : même champ, avec un bouton pour afficher ou masquer la saisie (cible de 32 px) */
export const PasswordField = React.forwardRef<HTMLInputElement, Omit<FieldProps, 'type'>>(({ id, label, hint, error, invalid, describedBy, className = '', ...input }, ref) => {
  const [visible, setVisible] = useState(false);
  return (
    <div data-field="">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <div className="relative">
        <input ref={ref} id={id} type={visible ? 'text' : 'password'} aria-invalid={error || invalid ? true : undefined}
          aria-describedby={describe(id, { hint, error, describedBy })} className={`sv-input h-10 text-[15px] pr-11 ${className}`} {...input} />
        <button type="button" onClick={() => setVisible(v => !v)} aria-controls={id} aria-pressed={visible}
          aria-label={visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
          className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-8 h-8 rounded-md text-ink-3 hover:text-ink hover:bg-overlay transition-colors">
          {visible ? <EyeOff className="w-4 h-4" aria-hidden /> : <Eye className="w-4 h-4" aria-hidden />}
        </button>
      </div>
      {hint && <Hint id={id}>{hint}</Hint>}
      <FieldError id={id} error={error} />
    </div>
  );
});
PasswordField.displayName = 'PasswordField';
