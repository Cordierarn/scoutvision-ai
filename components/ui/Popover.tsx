/**
 * Tessera - panneau ancré à un bouton (popover) et aide au clic (HelpTip)
 *
 * Source adaptée : shadcn/ui, `apps/v4/registry/bases/radix/ui/popover.tsx` (MIT), sur `@radix-ui/react-popover`
 * (MIT). De la recette : Root, Trigger, Portal + Content (`align`, `sideOffset`) et Close. Le thème shadcn n'est
 * pas repris : surface, bordure, ombre et texte viennent des jetons Tessera (`.sv-popover`).
 *
 * Radix apporte ce que l'infobulle CSS (`[data-tip]`) ne sait pas faire : ouverture au clic et au toucher,
 * fermeture par Échap ou par un clic à côté, focus rendu au bouton, placement qui évite les bords de l'écran et
 * ne dépend pas des zones défilantes (portail). Le contenu reste affiché tant qu'on ne le ferme pas
 * (WCAG 1.4.13).
 */
import React from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Info } from 'lucide-react';

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverClose = PopoverPrimitive.Close;

export const PopoverContent: React.FC<React.ComponentProps<typeof PopoverPrimitive.Content>> = ({
  className = '', align = 'center', sideOffset = 6, collisionPadding = 8, ...props
}) => (
  <PopoverPrimitive.Portal>
    <PopoverPrimitive.Content align={align} sideOffset={sideOffset} collisionPadding={collisionPadding}
      className={`sv-popover ${className}`} {...props} />
  </PopoverPrimitive.Portal>
);

/**
 * Aide au clic : un bouton « i » qui ouvre un court texte. Remplace l'infobulle au survol là où l'aide doit rester
 * accessible au toucher et au clavier. `label` nomme ce que l'aide explique (« Aide : contraintes »).
 */
export const HelpTip: React.FC<{ text: React.ReactNode; label?: string; align?: 'start' | 'center' | 'end'; className?: string }> = ({
  text, label, align = 'center', className = '',
}) => (
  <Popover>
    <PopoverTrigger type="button" aria-label={label ? `Aide : ${label}` : 'Aide'} data-help-tip=""
      className={`sv-help-tip normal-case tracking-normal font-normal ${className}`}>
      <Info className="w-3 h-3" aria-hidden />
    </PopoverTrigger>
    <PopoverContent align={align} className="max-w-[min(20rem,calc(100vw-1rem))] px-3 py-2 text-xs leading-relaxed text-ink-2 normal-case tracking-normal font-normal">
      {text}
    </PopoverContent>
  </Popover>
);
