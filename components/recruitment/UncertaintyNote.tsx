/**
 * ScoutVision - Recrutement : rappel de l'erreur historique d'une projection (dossier du candidat).
 * Dans son propre fichier : l'aide au clic (Radix) reste dans le lot du panneau Recrutement, chargé à la demande,
 * alors que `shared.tsx` sert aussi l'en-tête de la page et les rapports.
 */

import React from 'react';
import { projectionError } from '../../utils/recruitment';
import { HelpTip } from '../ui/Popover';
import { INTEGER } from './shared';

const TWO_DECIMALS = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Incertitude de la projection : erreur absolue moyenne historique de l'indice (validation
 * hors échantillon), jamais présentée comme un intervalle autour de la projection
 */
export const UncertaintyNote: React.FC<{ error: ReturnType<typeof projectionError>; className?: string }> = ({ error, className = '' }) => {
  if (!error) return <p className={`text-xs text-ink-4 ${className}`}>Erreur historique indisponible (validation du modèle absente).</p>;
  const kind = error.leagueChange ? 'changements de championnat' : 'changements de club dans un même championnat';
  return (
    <p className={`flex flex-wrap items-center gap-1 text-xs text-ink-3 num ${className}`}>
      MAE historique ≈ {INTEGER.format(error.mae)} pts · {INTEGER.format(error.moves)} transferts
      <HelpTip align="end" label="erreur historique" text={`Erreur absolue moyenne historique : ${TWO_DECIMALS.format(error.mae)} points d'indice sur ${INTEGER.format(error.moves)} ${kind} en validation hors échantillon ${error.season}. C'est l'écart moyen observé entre l'indice projeté et l'indice réellement obtenu, pas un intervalle autour de cette projection.`} />
    </p>
  );
};
