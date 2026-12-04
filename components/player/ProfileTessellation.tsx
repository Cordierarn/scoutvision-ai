/**
 * Tessera - tessellation de profil d'un rôle (fiche joueur, section « Profil tactique »)
 *
 * Vue facultative à côté de la liste des meilleurs rôles, qui reste en place. Forme compacte : une rangée par famille,
 * toutes de même hauteur, part de la famille dans le rôle écrite sous son nom. Chaque tuile est une métrique de
 * l'indice du rôle : largeur au prorata de son poids (rolePresets.json), couleur du palier du percentile du pipeline,
 * valeur toujours écrite (la couleur ne porte jamais seule l'information). Percentile absent : contour pointillé et
 * « N/D ». Le cuivre n'entoure que la tuile choisie ; il ne remplit jamais une tuile.
 * Équivalent textuel : la vue « Liste » (familles, poids, percentiles), affichée seule sous 640 px, et le détail de
 * la tuile choisie, annoncé aux lecteurs d'écran.
 */
import React, { useEffect, useId, useMemo, useState } from 'react';
import { PlayerData } from '../../types';
import { RolePreset } from '../../utils/rolePresets';
import { metricLabel } from '../../utils/labels';
import { PERCENTILE_TIERS, PercentileTier, TIER_ORDER } from '../../theme/percentile';
import { buildTessellation, TessellationTile } from './profileTessellation';

/** Classes écrites en toutes lettres (Tailwind ne garde que celles-là) : fond teinté du palier et bandeau plein */
const TILE: Record<PercentileTier, { fill: string; bar: string }> = {
  elite: { fill: 'bg-pct-5/30', bar: 'bg-pct-5' },
  above: { fill: 'bg-pct-4/30', bar: 'bg-pct-4' },
  average: { fill: 'bg-pct-3/20', bar: 'bg-pct-3' },
  below: { fill: 'bg-pct-2/30', bar: 'bg-pct-2' },
  weak: { fill: 'bg-pct-1/30', bar: 'bg-pct-1' },
};
const TIER_RANGE: Record<PercentileTier, string> = { elite: '≥ 90', above: '70-89', average: '31-69', below: '11-30', weak: '≤ 10' };

const pctFmt = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const share = (v: number) => `${pctFmt.format(v * 100)} %`;

/** Phrase complète d'une tuile : nom accessible et détail affiché */
export function tileDescription(t: TessellationTile): string {
  const label = metricLabel(t.metric);
  const kind = t.eliminatory && t.ranking ? 'critère éliminatoire et de classement' : t.eliminatory ? 'critère éliminatoire' : 'critère de classement';
  const weight = `poids ${share(t.roleShare)} de la définition du rôle`;
  if (t.percentile === null) return `${label} : donnée absente (N/D), ignorée dans l'indice ; ${weight} ; ${kind}`;
  const tier = PERCENTILE_TIERS[t.tier!].label.toLowerCase();
  const value = t.inverted
    ? `percentile ${t.percentile}, compté ${t.scored} (moins c'est mieux), palier ${tier}`
    : `percentile ${t.percentile}, palier ${tier}`;
  return `${label} : ${value} ; ${weight}, ${share(t.indexShare)} de l'indice ; ${kind}`;
}

interface RoleOption { name: string; preset: RolePreset; index: number }

interface ProfileTessellationProps {
  player: PlayerData;
  roles: RoleOption[];
  seasonLabel: string;
}

export const ProfileTessellation: React.FC<ProfileTessellationProps> = ({ player, roles, seasonLabel }) => {
  const uid = useId().replace(/:/g, '');
  const [roleName, setRoleName] = useState<string | null>(roles[0]?.name ?? null);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<'tiles' | 'list'>('tiles');
  useEffect(() => { setRoleName(roles[0]?.name ?? null); setSelected(null); }, [player, roles]);

  const role = roles.find(r => r.name === roleName) ?? roles[0];
  const layout = useMemo(() => (role ? buildTessellation(player, role.preset) : null), [player, role]);
  const selectedTile = layout?.rows.flatMap(r => r.tiles).find(t => t.metric === selected) ?? null;

  if (!role || !layout) {
    return <p className="text-xs text-ink-3">Aucune donnée disponible : aucun rôle évaluable pour ce poste.</p>;
  }

  const caption = `${role.name} · indice ${layout.index ?? 'N/D'}/100${layout.bonus ? ` (dont +${layout.bonus} pour le profil de milieu)` : ''}`
    + ` · percentiles du pipeline : joueurs du même rôle et du même niveau de compétition, saison ${seasonLabel}`
    + (layout.missing > 0 ? ` · ${layout.missing} métrique${layout.missing > 1 ? 's' : ''} sur ${layout.total} sans percentile` : '');

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {roles.length > 1 ? (
          <div className="sv-seg flex-wrap" role="group" aria-label="Rôle affiché">
            {roles.map(r => (
              <button key={r.name} type="button" onClick={() => { setRoleName(r.name); setSelected(null); }} aria-pressed={r.name === role.name}
                className={`sv-seg-btn px-2.5 ${r.name === role.name ? 'sv-seg-on' : ''}`}>
                {r.name}
              </button>
            ))}
          </div>
        ) : <span className="text-sm text-ink">{role.name}</span>}
        <div className="sv-seg hidden sm:inline-flex" role="group" aria-label="Présentation">
          {([['tiles', 'Tessellation'], ['list', 'Liste']] as const).map(([v, label]) => (
            <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v} className={`sv-seg-btn px-2.5 ${view === v ? 'sv-seg-on' : ''}`}>{label}</button>
          ))}
        </div>
      </div>

      <p id={`${uid}-legende`} className="text-xs text-ink-3 leading-relaxed">{caption}</p>

      {/* Tessellation : à partir de 640 px seulement (une colonne sur douze serait trop étroite sur un téléphone) */}
      {view === 'tiles' && (
        <div className="hidden sm:block" data-profile="tessellation">
          <div role="group" aria-label={`Tessellation du profil : ${role.name}`} aria-describedby={`${uid}-legende`} className="space-y-1.5">
            {layout.rows.map(row => (
              <div key={row.id} className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)] gap-x-3" data-family={row.id}>
                <div className="pt-1 border-t border-line-strong text-xs leading-snug">
                  <span className="block font-medium text-ink-2">{row.label}</span>
                  <span className="block text-ink-3 num">{share(row.share)} du rôle</span>
                </div>
                {/* Largeur au prorata du poids (flex-grow = colonnes allouées) ; une tuile trop étroite passe à la ligne */}
                <div className="flex flex-wrap gap-1">
                  {row.tiles.map(t => {
                    const on = selected === t.metric;
                    const style = t.tier ? TILE[t.tier] : null;
                    return (
                      <button key={t.metric} type="button" onClick={() => setSelected(on ? null : t.metric)} aria-pressed={on}
                        aria-label={tileDescription(t)} title={metricLabel(t.metric)} data-tile={t.tier ?? 'missing'}
                        style={{ flex: `${t.columns} 1 0%` }}
                        className={`relative min-w-[7rem] min-h-[4.5rem] flex flex-col gap-1 p-2 pt-2.5 rounded-sm text-left overflow-hidden transition-colors duration-fast ${style ? style.fill : 'border border-dashed border-line-control'} ${on ? 'ring-[2.5px] ring-selected ring-offset-2 ring-offset-surface' : ''}`}>
                        {style && <span className={`absolute inset-x-0 top-0 h-1 ${style.bar}`} aria-hidden />}
                        <span className="block text-xs text-ink-2 leading-tight break-words" aria-hidden>{metricLabel(t.metric)}</span>
                        <span className="flex flex-wrap items-baseline gap-x-1.5 min-w-0" aria-hidden>
                          <span className="text-sm font-semibold text-ink num">{t.percentile === null ? 'N/D' : `P${t.percentile}`}</span>
                          {t.inverted && t.percentile !== null && <span className="text-xs text-ink-2 num">compté {t.scored}</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-ink-2 min-h-[1rem]" aria-live="polite">
            {selectedTile ? tileDescription(selectedTile) : 'Choisissez une tuile pour lire son détail.'}
          </p>
        </div>
      )}

      {/* Liste par famille : équivalent textuel, seule présentation sous 640 px */}
      <div className={view === 'list' ? '' : 'sm:hidden'} data-profile="list">
        <table className="w-full text-xs">
          <caption className="sr-only">Métriques de l'indice du rôle {role.name}, par famille</caption>
          <thead>
            <tr className="text-left text-ink-3">
              <th scope="col" className="font-semibold pb-1.5">Métrique</th>
              <th scope="col" className="font-semibold pb-1.5 text-right">Poids</th>
              <th scope="col" className="font-semibold pb-1.5 text-right">Percentile</th>
            </tr>
          </thead>
          {layout.rows.map(row => (
            <tbody key={row.id}>
              <tr>
                <th scope="rowgroup" colSpan={3} className="pt-2.5 pb-1 text-left font-semibold text-ink-2 border-b border-line-strong">{row.label}</th>
              </tr>
              {row.tiles.map(t => (
                <tr key={t.metric} className="border-b border-line/60 h-7">
                  <th scope="row" className="font-normal text-left text-ink-2 pr-2">{metricLabel(t.metric)}{t.inverted && <span className="text-ink-3"> (moins c'est mieux)</span>}</th>
                  <td className="text-right text-ink-3 num whitespace-nowrap">{share(t.roleShare)}</td>
                  <td className="text-right whitespace-nowrap">
                    {t.percentile === null
                      ? <span className="inline-flex items-center gap-1.5 text-ink-3"><span className="w-2.5 h-2.5 rounded-sm border border-dashed border-line-control" aria-hidden />N/D</span>
                      : (
                        <span className="inline-flex items-center gap-1.5 num">
                          <span className={`w-2.5 h-2.5 rounded-sm ${TILE[t.tier!].bar}`} aria-hidden />
                          <span className="font-semibold text-ink">P{t.percentile}</span>
                          {t.inverted && <span className="text-ink-3">compté {t.scored}</span>}
                          <span className="sr-only">, palier {PERCENTILE_TIERS[t.tier!].label.toLowerCase()}</span>
                        </span>
                      )}
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3" aria-label="Légende" role="group">
        {TIER_ORDER.map(t => (
          <span key={t} className="inline-flex items-center gap-1.5">
            <span className={`w-2.5 h-2.5 rounded-sm ${TILE[t].bar}`} aria-hidden />{PERCENTILE_TIERS[t].label} {TIER_RANGE[t]}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm border border-dashed border-line-control" aria-hidden />N/D : percentile absent</span>
        <span className="hidden sm:inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm ring-2 ring-selected" aria-hidden />Tuile choisie</span>
      </div>
    </div>
  );
};

export default ProfileTessellation;
