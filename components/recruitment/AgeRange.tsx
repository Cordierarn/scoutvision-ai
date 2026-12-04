/**
 * ScoutVision - Recrutement : tranche d'âge à deux poignées
 *
 * Source adaptée : UI Pattern Atlas (ydj515/ui-pattern-atlas, MIT), `src/shared/ui/patterns/range-slider/RangeSlider.tsx` :
 * deux curseurs natifs (`input type="range"`) sur une même piste, chacun nommé, donc utilisables au clavier et
 * par les lecteurs d'écran sans rôle ARIA ajouté ; les poignées ne se croisent pas. Adaptations : jetons Tessera,
 * minimum et maximum peuvent être égaux (une seule année), clic sur la piste (pas de glisser obligatoire,
 * WCAG 2.5.7), et la recherche n'est lancée qu'à la fin du geste : pendant le glisser, seule l'étiquette suit.
 *
 * Le filtre ne change pas : `minAge` et `maxAge`, mêmes bornes, même recherche (`searchCandidates`).
 */

import React, { useEffect, useRef, useState } from 'react';

/** Borne les deux valeurs à la plage et empêche le croisement : la poignée déplacée s'arrête sur l'autre */
export function clampRange(low: number, high: number, min: number, max: number, moved: 'low' | 'high'): [number, number] {
  const within = (v: number) => Math.max(min, Math.min(max, Math.round(Number.isFinite(v) ? v : moved === 'low' ? min : max)));
  const lo = within(low);
  const hi = within(high);
  return moved === 'low' ? [Math.min(lo, hi), hi] : [lo, Math.max(hi, lo)];
}

/** Clic sur la piste : valeur visée et poignée la plus proche (à égalité, celle du côté du clic) */
export function trackTarget(ratio: number, low: number, high: number, min: number, max: number): { value: number; thumb: 'low' | 'high' } {
  const value = Math.round(min + Math.max(0, Math.min(1, ratio)) * (max - min));
  const toLow = Math.abs(value - low);
  const toHigh = Math.abs(value - high);
  return { value, thumb: toLow < toHigh || (toLow === toHigh && value < low) ? 'low' : 'high' };
}

const AgeRange: React.FC<{
  min: number;
  max: number;
  value: [number, number];
  /** Appelée à la fin du geste (relâchement, touche, clic sur la piste), jamais pendant le glisser */
  onCommit: (value: [number, number]) => void;
}> = ({ min, max, value, onCommit }) => {
  const [draft, setDraft] = useState<[number, number]>(value);
  const [seen, setSeen] = useState(value);
  // Valeur changée ailleurs (puce retirée, réglage de départ) : l'étiquette et les poignées suivent
  if (seen[0] !== value[0] || seen[1] !== value[1]) { setSeen(value); setDraft(value); }
  const lowRef = useRef<HTMLInputElement>(null);
  const highRef = useRef<HTMLInputElement>(null);
  const latest = useRef({ draft, value, onCommit });
  latest.current = { draft, value, onCommit };

  // `change` natif : émis au relâchement de la poignée et à chaque touche (React confond `change` et `input`)
  useEffect(() => {
    const commit = () => {
      const { draft: d, value: v, onCommit: send } = latest.current;
      if (d[0] !== v[0] || d[1] !== v[1]) send(d);
    };
    const inputs = [lowRef.current, highRef.current];
    inputs.forEach(el => el?.addEventListener('change', commit));
    return () => inputs.forEach(el => el?.removeEventListener('change', commit));
  }, []);

  const [low, high] = draft;
  const percent = (v: number) => ((Math.max(min, Math.min(max, v)) - min) / (max - min)) * 100;
  const move = (thumb: 'low' | 'high', v: number) => {
    const next = thumb === 'low' ? clampRange(v, high, min, max, 'low') : clampRange(low, v, min, max, 'high');
    latest.current.draft = next;
    setDraft(next);
    return next;
  };
  const onTrack = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    const { value: v, thumb } = trackTarget((e.clientX - box.left) / box.width, low, high, min, max);
    const next = move(thumb, v);
    if (next[0] !== value[0] || next[1] !== value[1]) onCommit(next);
  };

  return (
    <fieldset className="sv-label min-w-0" data-recruit="age-range">
      <legend className="flex items-baseline justify-between gap-3 w-full">
        <span>Âge</span>
        <output className="num normal-case tracking-normal font-medium text-xs text-ink" data-field="age-range">{low} – {high} ans</output>
      </legend>
      <div className="flex items-center gap-2 mt-1 normal-case tracking-normal font-normal">
        <span className="num text-xs text-ink-3" aria-hidden>{min}</span>
        <div className="sv-range w-36 sm:w-40" onPointerDown={onTrack}>
          <span className="sv-range-track" aria-hidden />
          <span className={`sv-range-fill ${low > min || high < max ? '' : '!bg-ink-4'}`} aria-hidden style={{ left: `${percent(low)}%`, right: `${100 - percent(high)}%` }} />
          <input ref={lowRef} type="range" name="minAge" aria-label="Âge minimum" aria-valuetext={`${low} ans`} min={min} max={max} step={1} value={low}
            style={{ zIndex: low > (min + max) / 2 ? 2 : 1 }} onChange={e => move('low', Number(e.target.value))} />
          <input ref={highRef} type="range" name="maxAge" aria-label="Âge maximum" aria-valuetext={`${high} ans`} min={min} max={max} step={1} value={high}
            style={{ zIndex: 1 }} onChange={e => move('high', Number(e.target.value))} />
        </div>
        <span className="num text-xs text-ink-3" aria-hidden>{max}</span>
      </div>
    </fieldset>
  );
};

export default AgeRange;
