/**
 * Tessera - confirmation d'une action qu'on ne peut pas annuler (retirer, vider, supprimer)
 *
 * Source adaptée : shadcn/ui, `apps/v4/registry/bases/radix/ui/alert-dialog.tsx` (MIT), sur
 * `@radix-ui/react-alert-dialog` (MIT). De la recette : Root, Portal, Overlay, Content, Title, Description, Cancel
 * et Action, assemblés ici en un seul composant piloté (`open` / `onOpenChange`). Le thème shadcn n'est pas repris :
 * surface, bordure, ombre, voile et boutons viennent des jetons Tessera (`.sv-dialog`, `.sv-btn`).
 *
 * Radix apporte ce que `window.confirm` et une confirmation en ligne ne font pas : rôle `alertdialog` nommé et
 * décrit, focus gardé dans la boîte et posé d'abord sur « Annuler », page inerte derrière, Échap annule, un clic à
 * côté ne confirme ni ne ferme (une suppression ne part jamais par accident), focus rendu ensuite.
 *
 * Focus à la fermeture : la boîte est pilotée, sans `Trigger` Radix, et Radix ne sait donc pas à qui rendre le focus
 * (il tomberait sur le document). Le composant retient l'élément qui avait le focus à l'ouverture et le lui rend.
 * `restoreFocus` désigne un autre élément quand celui-là a disparu avec l'action (la ligne supprimée) ; s'il renvoie
 * `null`, l'élément d'origine est repris.
 */
import React, { useRef } from 'react';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { buttonClassName } from './Button';

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Ce qui va se passer et ce qui est perdu : une ou deux phrases */
  description: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** `danger` : suppression (bouton rouge) ; `default` : action principale */
  tone?: 'danger' | 'default';
  onConfirm: () => void;
  restoreFocus?: () => HTMLElement | null | undefined;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open, onOpenChange, title, description, confirmLabel, cancelLabel = 'Annuler', tone = 'danger', onConfirm, restoreFocus,
}) => {
  // Élément qui avait le focus quand la boîte s'ouvre (lu avant que Radix ne déplace le focus sur « Annuler »)
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current && typeof document !== 'undefined') opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  wasOpen.current = open;
  return (
  <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
    <AlertDialog.Portal>
      <AlertDialog.Overlay className="sv-dialog-overlay" />
      <AlertDialog.Content className="sv-dialog" data-confirm-dialog=""
        onCloseAutoFocus={e => {
          e.preventDefault();
          const target = restoreFocus?.() ?? opener.current;
          if (target && target.isConnected) target.focus();
        }}>
        <AlertDialog.Title className="text-sm font-semibold text-ink leading-snug">{title}</AlertDialog.Title>
        <AlertDialog.Description className="mt-1.5 text-xs text-ink-2 leading-relaxed">{description}</AlertDialog.Description>
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <AlertDialog.Cancel className={buttonClassName('secondary')}>{cancelLabel}</AlertDialog.Cancel>
          <AlertDialog.Action className={buttonClassName(tone === 'danger' ? 'danger' : 'primary')} onClick={onConfirm}>{confirmLabel}</AlertDialog.Action>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Portal>
  </AlertDialog.Root>
  );
};

export default ConfirmDialog;
