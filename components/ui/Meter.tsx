/**
 * Tessera - jauge d'une quantité bornée (quota consommé sur une limite)
 *
 * Source adaptée : ui-pattern-atlas, `patterns/meter/Meter.tsx` (MIT) : `role="meter"` nommé par son libellé, valeur
 * dite en toutes lettres par `aria-valuetext`, texte visible à côté du libellé. Écarts : couleurs des jetons Tessera,
 * aucun seuil de couleur (le texte dit ce qui reste ; à la limite, le remplissage passe en ton d'attention et un signe
 * l'accompagne dans le texte voisin), aucune animation.
 *
 * La jauge n'affiche que les nombres reçus : elle ne calcule ni limite ni reste.
 */
import React, { useId } from 'react';

export const Meter: React.FC<{
  label: React.ReactNode;
  /** Nom accessible quand le libellé visible ne suffit pas hors contexte (« Analyses IA, aujourd'hui ») */
  name?: string;
  /** Quantité consommée */
  value: number;
  max: number;
  /** Ce que le nombre veut dire, lu et affiché : « 17 sur 20 restantes » */
  valueText: string;
  /** Limite atteinte : remplissage en ton d'attention */
  spent?: boolean;
  children?: React.ReactNode;
}> = ({ label, name, value, max, valueText, spent = false, children }) => {
  const labelId = useId();
  const ratio = max > 0 ? Math.min(Math.max(value / max, 0), 1) : 0;
  return (
    <div data-meter="">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[13px]">
        <span id={labelId} className="text-ink-2">{label}</span>
        <span className="font-medium text-ink tabular-nums">{valueText}</span>
      </div>
      <div role="meter" aria-label={name} aria-labelledby={name ? undefined : labelId} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(Math.max(value, 0), max)} aria-valuetext={valueText}
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line-strong">
        <div className={`h-full rounded-full ${spent ? 'bg-warn' : 'bg-ink-3'}`} style={{ width: `${ratio * 100}%` }} />
      </div>
      {children && <p className="mt-1.5 text-xs leading-relaxed text-ink-3">{children}</p>}
    </div>
  );
};
