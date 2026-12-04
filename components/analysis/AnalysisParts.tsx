/**
 * Tessera - pièces de présentation partagées par Comparaison, Joueurs similaires et Chasseur de pépites
 *
 * Présentation seulement : aucune valeur calculée ici. Une donnée absente reste absente (« – » ou « Âge inconnu »),
 * jamais 0. Le cuivre n'apparaît pas : le poste, l'âge et la saison sont des faits en encre neutre.
 * La valeur marchande, le contrat et l'estimation (Transfermarkt) ne s'affichent qu'avec le droit `market.values` ;
 * sans ce droit, ils ne sont pas dessinés du tout (le serveur les remet déjà à null) et une phrase dit pourquoi.
 */
import React from 'react';
import { Info, Lock, MapPin } from 'lucide-react';
import { PlayerData, getPlayerSeasonTag } from '../../types';
import { positionLabel, positionName } from '../../utils/labels';
import { metricValue } from '../../utils/metricFormat';
import { isCup, seasonInProgress } from '../../utils/playerContext';
import { getFlagUrl } from '../../utils/flags';
import { nationName } from '../../utils/nations';
import { can, currentEntitlements, lockedMessage } from '../../services/entitlements';
import { CompetitionBadge, CountryFlag, PlayerAvatar, TeamLogo } from '../Media';

/** Le compte voit-il la valeur marchande, le contrat et l'estimation ? (lecture du droit, jamais un calcul) */
export const marketVisible = (): boolean => can('market.values');

/** Phrase d'indisponibilité de la valeur, du contrat et de l'estimation pour ce compte */
export const marketLockedText = (label = 'Valeur de marché, contrat et estimation'): string =>
  lockedMessage(label, currentEntitlements(), 'market.values');

export const MarketLockNote: React.FC<{ label?: string; className?: string }> = ({ label, className = '' }) => (
  <p className={`flex items-start gap-1.5 text-xs text-ink-3 leading-snug ${className}`} data-analysis="market-locked">
    <Lock className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden />{marketLockedText(label)}
  </p>
);

/** Note de contexte (groupe de référence, échantillon) : encre secondaire, icône neutre */
export const ContextNote: React.FC<{ children: React.ReactNode; className?: string; label?: string }> = ({ children, className = '', label }) => (
  <section aria-label={label} className={`flex gap-2.5 text-xs text-ink-2 leading-relaxed ${className}`}>
    <Info className="w-3.5 h-3.5 text-ink-3 mt-0.5 shrink-0" aria-hidden />
    <div className="space-y-1 min-w-0">{children}</div>
  </section>
);

/**
 * Identité d'un joueur : photo ou initiales, nom (jamais tronqué), club, compétition, nationalité, puis poste,
 * âge et saison en étiquettes neutres. `as` fixe le niveau du titre (h2 dans une carte de comparaison).
 */
export const PlayerIdentity: React.FC<{
  player: PlayerData;
  size?: 'md' | 'lg';
  as?: 'h2' | 'h3' | 'div';
  tags?: boolean;
  className?: string;
}> = ({ player: p, size = 'md', as: Title = 'div', tags = true, className = '' }) => {
  const age = metricValue(p, 'Age');
  const matches = metricValue(p, 'Matches played');
  const nation = typeof p['Passport country'] === 'string' ? p['Passport country'] : undefined;
  return (
    <div className={`flex items-start gap-3 min-w-0 ${className}`} data-analysis="identity">
      <PlayerAvatar player={p} size={size} />
      <div className="min-w-0 flex-1">
        <Title className={`${size === 'lg' ? 'font-serif text-lg leading-6' : 'text-sm leading-snug'} font-medium text-ink break-words`}>{p.Player || 'Joueur inconnu'}</Title>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-xs text-ink-2">
          <span className="inline-flex items-center gap-1 min-w-0"><TeamLogo src={p['Team logo'] as string | undefined} name={p.Team} size="xs" /><span className="break-words">{p.Team || 'Club inconnu'}</span></span>
          <CompetitionBadge competition={p.Competition} className="max-w-full" />
          {nation && (
            <span className="inline-flex items-center gap-1" title={nationName(nation)}>
              {getFlagUrl(nation) ? <CountryFlag code={nation} fallbackClassName={null} /> : <MapPin className="w-3 h-3 text-ink-3" aria-hidden />}
              <span className="sr-only">Nationalité : </span>{nation}
            </span>
          )}
        </div>
        {tags && (
          <div className="flex flex-wrap items-center gap-1 mt-1.5">
            <span className="sv-tag" title={positionName(p.Position)}>{p.Position ? positionLabel(p.Position) : 'Poste inconnu'}</span>
            <span className="sv-tag !font-normal">{age !== null ? `${age} ans` : 'Âge inconnu'}</span>
            <span className="sv-tag !font-normal" title="Saison">{getPlayerSeasonTag(p)}</span>
            {isCup(p) && <span className="sv-tag !font-normal">Coupe</span>}
            {seasonInProgress(p) && (
              <span className="sv-tag !font-normal text-ink-2" title="Échantillon limité : la saison n'est pas terminée. Ce n'est pas une performance inférieure.">
                <span className="w-1.5 h-1.5 rounded-full bg-ink-3" aria-hidden />
                Saison en cours{matches !== null ? ` · ${matches} match${matches > 1 ? 's' : ''}` : ''}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

/** Fait chiffré compact (cartes de joueurs) : libellé 12 px, valeur en chiffres tabulaires, « – » si absent */
export const Fact: React.FC<{ label: React.ReactNode; value: React.ReactNode; sub?: React.ReactNode; className?: string }> = ({ label, value, sub, className = '' }) => (
  <div className={`bg-surface px-3 py-2 min-w-0 ${className}`}>
    <div className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-3">{label}</div>
    <div className="mt-0.5 text-sm font-semibold text-ink num break-words">{value}</div>
    {sub && <div className="text-xs text-ink-3 leading-snug break-words">{sub}</div>}
  </div>
);
