/**
 * ScoutVision - Recrutement : nuage valeur Transfermarkt / projection, frontière valeur-performance.
 * Visualisation secondaire : la liste porte toutes les informations (valeur, projection,
 * efficient). Le graphique est monté après mesure de sa largeur (pas de rendu à -1 px).
 *
 * Phase 5C.5B : textes à 12 px, candidat ouvert cerclé de cuivre (sélection, jamais une valeur).
 * Phase 5C.5B.1 (Recharts, déjà installé) : zone au-dessus de la projection du titulaire (`ReferenceArea`),
 * repères du dossier ouvert sur les deux axes (`ReferenceLine`) et anneau au premier plan (`ReferenceDot`),
 * point survolé marqué (`activeShape`), infobulle complète, ligne de lecture du dossier ouvert, et les données du
 * nuage en tableau (motif « scatter-plot » de UI Pattern Atlas, MIT) : l'accès au clavier passe par ce tableau,
 * le graphique lui-même n'est plus un arrêt de tabulation muet (`accessibilityLayer` coupé sous `role="img"`).
 * Les points, les axes, l'échelle logarithmique, les marges et la frontière ne changent pas.
 */

import React, { useState } from 'react';
import { CartesianGrid, ReferenceArea, ReferenceDot, ReferenceLine, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts';
import { Candidate, displayIndex } from '../../utils/recruitment';
import { formatEuro } from '../../utils/format';
import { positionLabel } from '../../utils/labels';
import { useElementWidth } from '../Pitch';
import { Delta } from '../ui';
import { REFERENCE, CONTEXT, INK, INTERVAL_OPACITY, SELECTION } from '../../theme/charts';
import { candidateKey } from './CandidateTable';

const HEIGHT = 300;
const LOG_TICKS = [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 25, 50, 100, 200];

interface Point { x: number; y: number; name: string; team: string; id: string; c: Candidate }

interface DotProps { cx?: number; cy?: number; color: string; payload?: Point; selectedId?: string; active?: boolean }

// Point de 8 px avec anneau de la couleur du fond, zone de clic de 24 px ; survol : anneau d'encre (jamais de cuivre)
const Dot: React.FC<DotProps> = ({ cx, cy, color, payload, selectedId, active }) => {
  if (cx === undefined || cy === undefined) return null;
  const selected = !!selectedId && payload?.id === selectedId;
  return (
    <g style={{ cursor: 'pointer' }} data-scatter-point data-selected={selected ? '' : undefined}>
      <circle cx={cx} cy={cy} r={12} fill="transparent" />
      {active && !selected && <circle cx={cx} cy={cy} r={8} fill="none" stroke={INK.primary} strokeWidth={1.5} data-scatter-hover />}
      <circle cx={cx} cy={cy} r={5} fill={color} stroke={INK.surface} strokeWidth={2} />
    </g>
  );
};

/** Gain projeté vs titulaire, en points d'indice affichés (la même soustraction que la liste) */
const gainOf = (c: Candidate, baseline?: number) => (baseline !== undefined ? displayIndex(c.forecast.next) - displayIndex(baseline) : undefined);

const ValueScatter: React.FC<{
  candidates: Candidate[];
  baseline?: number;
  baselineName?: string;
  /** Candidat dont le dossier est ouvert : cerclé dans le nuage */
  selectedId?: string;
  onPick: (id: string) => void;
}> = ({ candidates, baseline, baselineName, selectedId, onPick }) => {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [tableOpen, setTableOpen] = useState(false);
  const priced = candidates.filter(c => c.market?.value);
  const toPoint = (c: Candidate): Point => ({
    x: c.market!.value! / 1e6, y: c.forecast.next, name: c.player.Player, team: c.player.Team, id: candidateKey(c), c,
  });
  const frontier = priced.filter(c => c.efficient).map(toPoint).sort((a, b) => a.x - b.x);
  const others = priced.filter(c => !c.efficient).map(toPoint);
  const unpriced = candidates.length - priced.length;
  if (priced.length === 0) return <p className="text-xs text-ink-3">Aucun candidat de la liste n'a de valeur Transfermarkt connue.</p>;

  const xs = priced.map(c => c.market!.value! / 1e6);
  const lo = Math.min(...xs) / 1.3;
  const hi = Math.max(...xs) * 1.3;
  const ticks = LOG_TICKS.filter(t => t >= lo && t <= hi);
  const ys = [...priced.map(c => c.forecast.next), ...(baseline !== undefined ? [baseline] : [])];
  const yLo = Math.max(0, Math.floor((Math.min(...ys) - 5) / 10) * 10);
  const yHi = Math.min(100, Math.ceil((Math.max(...ys) + 5) / 10) * 10);
  const yTicks = Array.from({ length: (yHi - yLo) / 10 + 1 }, (_, i) => yLo + 10 * i);
  const pick = (d: unknown) => { const id = (d as { payload?: Point }).payload?.id; if (id) onPick(id); };

  const open = selectedId ? candidates.find(c => candidateKey(c) === selectedId) : undefined;
  const openPoint = open?.market?.value ? toPoint(open) : undefined;
  const openGain = open ? gainOf(open, baseline) : undefined;
  const above = baseline !== undefined ? priced.filter(c => displayIndex(c.forecast.next) > displayIndex(baseline)).length : undefined;

  return (
    <figure className="m-0">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-ink-3 mb-2" data-recruit="scatter-legend">
        <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: REFERENCE }} aria-hidden /> Efficient valeur-performance</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: CONTEXT }} aria-hidden /> Autres candidats</span>
        {baseline !== undefined && (
          <span className="inline-flex items-center gap-1.5"><span className="w-4 border-t border-dashed border-ink-3" aria-hidden /> {baselineName ?? 'Titulaire'}, projeté</span>
        )}
        {baseline !== undefined && (
          <span className="inline-flex items-center gap-1.5"><span className="w-3 h-2.5 rounded-sm border border-line-strong overflow-hidden" aria-hidden><span className="block w-full h-full" style={{ backgroundColor: CONTEXT, opacity: INTERVAL_OPACITY }} /></span> Projection au-dessus du titulaire</span>
        )}
        {openPoint && (
          <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-full border-2 border-accent" aria-hidden /> Dossier ouvert</span>
        )}
      </div>
      {open && (
        <p className="text-xs text-ink-2 mb-2 leading-snug" data-recruit="scatter-readout">
          <span className="text-ink-3">Dossier ouvert : </span>
          <span className="text-ink font-medium">{open.player.Player}</span>
          {openPoint
            ? <> · valeur <span className="num">{formatEuro(open.market!.value!)}</span> · projection <span className="num">{displayIndex(open.forecast.next)}</span></>
            : <> · projection <span className="num">{displayIndex(open.forecast.next)}</span> · sans valeur connue, absent du nuage</>}
          {openGain !== undefined && <> (<Delta value={openGain} /> vs titulaire)</>}
        </p>
      )}
      <p className="text-xs text-ink-3 mb-0.5" aria-hidden>Projection chez nous (indice du rôle, 0-100)</p>
      <div ref={ref} style={{ height: HEIGHT }} role="img"
        aria-label={`Nuage de ${priced.length} candidats : valeur Transfermarkt en abscisse (échelle logarithmique), projection en ordonnée ; ${frontier.length} efficients valeur-performance${above !== undefined ? `, ${above} au-dessus de la projection du titulaire` : ''}. Les mêmes valeurs figurent dans la liste et dans le tableau sous le graphique.`}>
        {width > 0 && (
          <ScatterChart width={width} height={HEIGHT} margin={{ top: 10, right: 16, bottom: 24, left: 0 }} accessibilityLayer={false}>
            <CartesianGrid stroke={INK.grid} />
            <XAxis type="number" dataKey="x" scale="log" domain={[lo, hi]} ticks={ticks} allowDataOverflow
              tickFormatter={(v: number) => formatEuro(v * 1e6)} stroke={INK.axis} tick={{ fill: INK.muted, fontSize: 12 }}
              label={{ value: 'Valeur Transfermarkt (échelle logarithmique)', position: 'insideBottom', offset: -14, fill: INK.muted, fontSize: 12 }} />
            <YAxis type="number" dataKey="y" domain={[yLo, yHi]} ticks={yTicks} stroke={INK.axis} tick={{ fill: INK.muted, fontSize: 12 }} width={36} />
            {baseline !== undefined && <ReferenceArea y1={baseline} y2={yHi} fill={CONTEXT} fillOpacity={INTERVAL_OPACITY} stroke="none" ifOverflow="hidden" />}
            {baseline !== undefined && <ReferenceLine y={baseline} stroke={INK.muted} strokeDasharray="4 3" strokeWidth={1} />}
            {openPoint && <ReferenceLine x={openPoint.x} stroke={SELECTION} strokeDasharray="2 3" strokeWidth={1} ifOverflow="hidden" />}
            {openPoint && <ReferenceLine y={openPoint.y} stroke={SELECTION} strokeDasharray="2 3" strokeWidth={1} ifOverflow="hidden" />}
            <Tooltip cursor={false} content={({ payload }) => {
              const p = payload?.[0]?.payload as Point | undefined;
              if (!p) return null;
              const gain = gainOf(p.c, baseline);
              return (
                <div className="sv-tooltip max-w-[16rem]" data-recruit="scatter-tooltip">
                  <div className="text-ink font-semibold text-sm leading-snug">{p.name} <span className="text-xs text-ink-3 font-normal">{positionLabel(p.c.player.Position)}</span></div>
                  <div className="text-ink-3">{p.team}{p.c.player.Age != null ? ` · ${p.c.player.Age} ans` : ''}</div>
                  <dl className="mt-1 grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5 justify-between">
                    <dt className="text-ink-3">Projection chez nous</dt>
                    <dd className="text-right text-ink num font-semibold">{displayIndex(p.y)}</dd>
                    {gain !== undefined && <><dt className="text-ink-3">Gain vs titulaire</dt><dd className="text-right"><Delta value={gain} /></dd></>}
                    <dt className="text-ink-3">Valeur Transfermarkt</dt>
                    <dd className="text-right text-ink num">{formatEuro(p.x * 1e6)}</dd>
                  </dl>
                  {p.c.efficient && <div className="mt-1 text-ink-2">Efficient valeur-performance</div>}
                  <div className="mt-1 text-ink-3">Cliquer ouvre le dossier.</div>
                </div>
              );
            }} />
            <Scatter data={others} fill={CONTEXT} isAnimationActive={false} onClick={pick}
              shape={(props: unknown) => <Dot {...(props as DotProps)} color={CONTEXT} selectedId={selectedId} />}
              activeShape={(props: unknown) => <Dot {...(props as DotProps)} color={CONTEXT} selectedId={selectedId} active />} />
            <Scatter data={frontier} fill={REFERENCE} line={{ stroke: REFERENCE, strokeWidth: 2 }} lineType="joint" isAnimationActive={false} onClick={pick}
              shape={(props: unknown) => <Dot {...(props as DotProps)} color={REFERENCE} selectedId={selectedId} />}
              activeShape={(props: unknown) => <Dot {...(props as DotProps)} color={REFERENCE} selectedId={selectedId} active />} />
            {openPoint && (
              <ReferenceDot x={openPoint.x} y={openPoint.y} r={9} zIndex={700} ifOverflow="hidden"
                shape={(props: { cx?: number; cy?: number }) => <circle cx={props.cx} cy={props.cy} r={9} fill="none" stroke={SELECTION} strokeWidth={2} pointerEvents="none" data-scatter-ring />} />
            )}
          </ScatterChart>
        )}
      </div>
      <figcaption className="text-xs text-ink-3 mt-1 leading-snug">
        Visualisation secondaire : cliquez un point pour ouvrir son dossier. La liste porte les mêmes valeurs.
        {unpriced > 0 && ` ${unpriced} candidat${unpriced > 1 ? 's' : ''} sans valeur connue, absent${unpriced > 1 ? 's' : ''} du nuage.`}
      </figcaption>
      <details className="mt-2 text-xs" data-recruit="scatter-data" onToggle={e => setTableOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary className="cursor-pointer w-fit text-ink-2 hover:text-ink">Données du nuage en tableau ({priced.length} candidat{priced.length > 1 ? 's' : ''})</summary>
        {tableOpen && (
          <table className="sv-table mt-2 [&_th]:!px-2 [&_td]:!px-2">
            <caption className="sr-only">Candidats du nuage : valeur Transfermarkt, projection chez nous, efficient valeur-performance. Le nom ouvre le dossier.</caption>
            <thead>
              <tr>
                <th scope="col">Joueur</th>
                <th scope="col" className="text-right">Valeur</th>
                <th scope="col" className="text-right">Proj.</th>
                <th scope="col">Efficient</th>
              </tr>
            </thead>
            <tbody>
              {priced.map(c => {
                const id = candidateKey(c);
                return (
                  <tr key={id} aria-current={id === selectedId ? 'true' : undefined} className={id === selectedId ? '[&>td]:!bg-raised' : ''}>
                    <td>
                      <button type="button" className="text-left text-ink hover:underline [overflow-wrap:anywhere]" onClick={() => onPick(id)}
                        aria-label={`${c.player.Player} : afficher le dossier`}>{c.player.Player}</button>
                      <span className="block text-ink-3 [overflow-wrap:anywhere]">{c.player.Team}</span>
                    </td>
                    <td className="text-right num whitespace-nowrap">{formatEuro(c.market!.value!)}</td>
                    <td className="text-right num">{displayIndex(c.forecast.next)}</td>
                    <td>{c.efficient ? 'Oui' : <span className="text-ink-3">–</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </details>
    </figure>
  );
};

export default React.memo(ValueScatter);
