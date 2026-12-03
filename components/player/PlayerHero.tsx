/**
 * Tessera - en-tête de la fiche joueur : identité, contexte de la saison, faits clés et actions
 *
 * Le poste et le rôle sont écrits en encre neutre : le cuivre reste réservé à la marque, à la sélection, au focus et
 * aux actions principales (brand/DESIGN.md). Photo ou logo absents : initiales et écusson neutre (components/Media).
 */
import React from 'react';
import { MapPin } from 'lucide-react';
import { PlayerData, getPlayerSeasonTag } from '../../types';
import { styleLabel } from '../../utils/labels';
import { getFlagUrl } from '../../utils/flags';
import { CompetitionBadge, CountryFlag, PlayerAvatar, TeamLogo } from '../Media';
import { HeroFact } from './playerProfile';

interface PlayerHeroProps {
  player: PlayerData;
  facts: HeroFact[];
  /** Saison en cours : mention et aide sur la taille de l'échantillon */
  inProgress: { matches: number; help: string } | null;
  /** Actions existantes (suivi, export PDF, rapport) */
  actions: React.ReactNode;
  /** Message d'erreur d'une action (export) */
  alert?: React.ReactNode;
}

export const PlayerHero: React.FC<PlayerHeroProps> = ({ player, facts, inProgress, actions, alert }) => (
  <section aria-labelledby="fiche-nom" className="sv-panel overflow-hidden" data-profile="hero">
    <div className="flex flex-col lg:flex-row lg:items-start gap-4 p-4 sm:p-5">
      <div className="flex gap-4 min-w-0 flex-1">
        <PlayerAvatar player={player} size="xl" />
        <div className="min-w-0 flex-1">
          <h1 id="fiche-nom" className="font-serif text-2xl sm:text-[28px] leading-tight font-medium text-ink tracking-[-0.01em] break-words">{player.Player}</h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 mt-2 text-sm text-ink-2">
            <span className="flex items-center gap-1.5 min-w-0"><TeamLogo src={player['Team logo']} name={player.Team} size="xs" /><span className="min-w-0 break-words">{player.Team || 'Club inconnu'}</span></span>
            <CompetitionBadge competition={player.Competition} />
            {player['Passport country'] && (
              <span className="flex items-center gap-1.5">
                {getFlagUrl(player['Passport country']) ? <CountryFlag code={player['Passport country']} /> : <MapPin className="w-3.5 h-3.5 text-ink-3" aria-hidden />}
                <span><span className="sr-only">Nationalité : </span>{player['Passport country']}</span>
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
            <span className="inline-flex items-center h-6 px-2 rounded border border-line-strong text-xs font-medium text-ink-2"><span className="sr-only">Saison </span>{getPlayerSeasonTag(player)}</span>
            {inProgress && (
              <span className="inline-flex items-center gap-1.5 h-6 px-2 rounded border border-line-strong text-xs text-ink-2 cursor-help" tabIndex={0}
                data-tip={inProgress.help} data-tip-wide="" data-tip-pos="bottom" data-tip-align="start">
                <span className="w-1.5 h-1.5 rounded-full bg-ink-3" aria-hidden />
                Saison en cours · {inProgress.matches} match{inProgress.matches > 1 ? 's' : ''}
              </span>
            )}
            {player['Team style'] && (
              <span className="inline-flex items-center h-6 px-2 rounded border border-line-strong text-xs text-ink-2" title="Style de jeu de l'équipe cette saison (ACP + k-means sur les indicateurs d'équipe)">
                Équipe : {styleLabel(player['Team style'])}
              </span>
            )}
          </div>
        </div>
      </div>
      <div className="flex flex-col items-start lg:items-end gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2 lg:justify-end" role="group" aria-label="Actions sur le joueur">{actions}</div>
        {alert}
      </div>
    </div>

    {/* Grille sans case vide : six faits (2, 3 puis 6 colonnes) ou quatre sans les données Transfermarkt (2 puis 4) */}
    <dl className={`grid grid-cols-2 gap-px bg-line border-t border-line ${facts.length === 6 ? 'sm:grid-cols-3 xl:grid-cols-6' : 'sm:grid-cols-4'}`}>
      {facts.map(f => (
        <div key={f.id} className="bg-surface px-4 py-3 min-w-0" data-fact={f.id}>
          <dt className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-3">{f.label}</dt>
          <dd className={`mt-1 text-base font-semibold leading-tight break-words ${f.value === null ? 'text-ink-3' : 'text-ink'}`}>{f.value ?? 'N/D'}</dd>
          {f.sub && <dd className="mt-0.5 text-xs text-ink-3 leading-snug">{f.sub}</dd>}
        </div>
      ))}
    </dl>
  </section>
);

export default PlayerHero;
