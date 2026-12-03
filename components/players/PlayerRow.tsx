/**
 * Tessera - ligne de la Base joueurs
 *
 * Composant mémorisé : suivre un joueur, déplacer le focus ou ouvrir le sélecteur de colonnes ne redessine que les
 * lignes concernées. Les valeurs affichées sont celles du pipeline, sans calcul : une valeur absente reste un tiret
 * nommé « donnée absente », jamais un zéro (présentation inspirée de ScoutLens, Atongers/ScoutLens, MIT :
 * `StatsBreakdownTable.tsx`, `utils/format.ts`).
 */
import React from 'react';
import { Eye, Star } from 'lucide-react';
import { PlayerData } from '../../types';
import { getPlayerSeasonTag } from '../../types';
import { formatEuro } from '../../utils/format';
import { positionLabel, positionName } from '../../utils/labels';
import { nationName } from '../../utils/nations';
import { isRowActivation } from '../../utils/rowKeys';
import { CompetitionBadge, CountryFlag, PlayerAvatar, TeamLogo } from '../Media';
import { PercentileValue } from '../ui';

// Percentiles PitchAPI (« X pct ») : même rôle, même niveau de compétition, même saison
export const PERCENTILE_TIP = 'Percentile de la note (0-100) parmi les joueurs du même rôle (GK, CB, FB, WB, DM, CM, AM, W, ST) et du même niveau de compétition, sur la même saison.\nComparaison par rôle et par niveau, pas par compétition.';

// Nombres au format français, un formateur par nombre de décimales (créer un Intl.NumberFormat
// par cellule coûte cher sur des centaines de lignes)
const FR_FORMATS = new Map<number, Intl.NumberFormat>();
export const formatFr = (v: number, digits: number) => {
  let f = FR_FORMATS.get(digits);
  if (!f) { f = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits }); FR_FORMATS.set(digits, f); }
  return f.format(v);
};

/** Valeur absente : tiret visible, nommé pour les lecteurs d'écran et au survol ; jamais un zéro */
export const Missing: React.FC = () => (
  <span className="text-ink-4" title="Donnée absente"><span aria-hidden>–</span><span className="sr-only">donnée absente</span></span>
);

const FLAG_FALLBACK = 'h-4 px-1 text-xs';

export interface PlayerRowProps {
  player: PlayerData;
  watched: boolean;
  selected: boolean;
  /** Seule ligne atteinte par Tab ; les flèches passent d'une ligne à l'autre */
  tabStop: boolean;
  multiSeason: boolean;
  showContract: boolean;
  showMinutes: boolean;
  statColumns: string[];
  integerColumns: ReadonlySet<string>;
  sortField: string;
  onOpen: (player: PlayerData) => void;
  onToggleWatch: (player: PlayerData) => void;
  onFocusRow: (player: PlayerData) => void;
}

const PlayerRowInner: React.FC<PlayerRowProps> = ({ player, watched, selected, tabStop, multiSeason, showContract, showMinutes, statColumns, integerColumns, sortField, onOpen, onToggleWatch, onFocusRow }) => {
  // Colonne triée légèrement teintée : facilite la comparaison verticale
  const sorted = (field: string) => (sortField === field ? 'bg-accent/[0.035]' : '');
  const tab = tabStop ? 0 : -1;
  const country = player['Passport country'] ? String(player['Passport country']) : '';
  const value = player['Market value'];

  const stat = (key: string) => {
    const v = player[key];
    if (typeof v !== 'number') return <Missing />;
    const digits = integerColumns.has(key) ? 0 : key.endsWith(', %') ? 1 : 2;
    // Zéro atténué : les valeurs non nulles ressortent à la lecture d'une colonne
    return <span className={v === 0 ? 'text-ink-4' : ''}>{formatFr(v, digits)}</span>;
  };

  return (
    <tr
      className={`group cursor-pointer [&:hover>td]:!bg-raised focus-visible:outline-none [&:focus-visible>td]:!bg-raised [&:focus-visible>td:first-child]:shadow-[inset_2px_0_0_var(--ts-color-focus-ring)] ${selected ? 'sv-row-selected' : ''}`}
      onClick={() => onOpen(player)}
      onKeyDown={e => { if (isRowActivation(e)) { e.preventDefault(); onOpen(player); } }}
      onFocus={() => onFocusRow(player)}
      tabIndex={tab}
      aria-label={`Ouvrir la fiche de ${player.Player}`}
      aria-current={selected ? 'true' : undefined}
    >
      <td role="rowheader" className="!pl-4 sm:!pl-5 sticky left-0 z-[1] bg-canvas">
        <div className="flex items-center gap-2.5 min-w-[10rem] sm:min-w-[12rem] max-w-[11rem] sm:max-w-[17rem]">
          <PlayerAvatar player={player} size="sm" className="[&>span:first-child]:!text-xs" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-sm font-medium text-ink truncate group-hover:text-accent-strong transition-colors" title={player.Player}>{player.Player}</span>
              {multiSeason && <span className="sv-tag !h-[18px] !px-1 !text-xs !font-medium shrink-0">{getPlayerSeasonTag(player)}</span>}
            </div>
            {(country || player.Team) && (
              <div className="flex items-center gap-1 min-w-0 text-xs text-ink-3">
                {country && <CountryFlag code={country} className="w-3.5 h-2.5" fallbackClassName={null} />}
                {country && <span className="truncate max-w-[4.5rem] sm:max-w-none shrink-0 sm:shrink" title={country}>{nationName(country)}</span>}
                {/* Sous 640 px, le club suit le nom : la colonne Club est plus loin dans le défilement horizontal */}
                {player.Team && <span className="sm:hidden truncate">{country ? '· ' : ''}{player.Team}</span>}
              </div>
            )}
          </div>
        </div>
      </td>
      <td className={`text-right text-ink-2 ${sorted('Age')}`}>{typeof player.Age === 'number' ? player.Age : <Missing />}</td>
      <td className={sorted('Position')}><span className="sv-tag !text-xs" title={positionName(player.Position)}>{positionLabel(player.Position)}</span></td>
      <td className={sorted('Team')}>
        <div className="min-w-0 max-w-[15rem]">
          <span className="flex items-center gap-1.5 min-w-0 text-ink">
            <TeamLogo src={player['Team logo'] as string | undefined} name={player.Team} size="xs" className="!w-5 !h-5" />
            <span className="truncate" title={player.Team}>{player.Team}</span>
          </span>
          {player.Competition && <CompetitionBadge competition={player.Competition} className="max-w-full pl-[26px] text-xs text-ink-3" flagFallbackClassName={FLAG_FALLBACK} />}
        </div>
      </td>
      <td className={`text-right whitespace-nowrap ${typeof value === 'number' ? 'text-ink font-medium' : ''} ${sorted('Market value')}`}>
        {Number(value) ? formatEuro(Number(value)) : <Missing />}
      </td>
      {showContract && (
        <td className={`text-right text-ink-2 whitespace-nowrap ${sorted('Contract expires')}`}>
          {player['Contract expires'] ? String(player['Contract expires']).slice(0, 7).split('-').reverse().join('/') : <Missing />}
        </td>
      )}
      {showMinutes && (
        <td className={`text-right text-ink-2 whitespace-nowrap ${sorted('Minutes played')}`}>
          {typeof player['Minutes played'] === 'number' ? formatFr(player['Minutes played'], 0) : <Missing />}
        </td>
      )}
      {statColumns.map(k => (
        <td key={k} className={`text-right whitespace-nowrap ${k === 'xG' || k === 'xA' ? 'text-ink' : 'text-ink-2'} ${sorted(k)}`}>
          {k === 'Rating' && typeof player.Rating === 'number' ? (
            <span className="inline-flex items-center justify-end gap-2">
              {formatFr(player.Rating, 2)}
              {typeof player['Rating pct'] === 'number' && (
                <PercentileValue value={player['Rating pct'] as number} className="text-xs w-10 justify-end"
                  tip={`P${Math.round(player['Rating pct'] as number)} · ${PERCENTILE_TIP}`} />
              )}
            </span>
          ) : stat(k)}
        </td>
      ))}
      <td className="!pr-4 sm:!pr-5">
        <div className="flex justify-end gap-0.5">
          <button
            type="button"
            tabIndex={tab}
            onClick={e => { e.stopPropagation(); onToggleWatch(player); }}
            className={`sv-icon-btn ${watched ? '!text-accent' : 'text-ink-3 group-hover:text-ink focus-visible:text-ink'}`}
            data-tip={watched ? 'Retirer de la liste de suivi' : 'Ajouter à la liste de suivi'}
            data-tip-pos="left"
            aria-label={watched ? `Retirer ${player.Player} de la liste de suivi` : `Ajouter ${player.Player} à la liste de suivi`}
            aria-pressed={watched}
          >
            <Star className={`w-4 h-4 ${watched ? 'fill-accent' : ''}`} aria-hidden />
          </button>
          <button
            type="button"
            tabIndex={tab}
            onClick={e => { e.stopPropagation(); onOpen(player); }}
            className="sv-icon-btn text-ink-3 group-hover:text-ink focus-visible:text-ink"
            data-tip="Voir la fiche"
            data-tip-pos="left"
            aria-label={`Voir la fiche de ${player.Player}`}
          >
            <Eye className="w-4 h-4" aria-hidden />
          </button>
        </div>
      </td>
    </tr>
  );
};

export const PlayerRow = React.memo(PlayerRowInner);
