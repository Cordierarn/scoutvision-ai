/**
 * ScoutVision - Analyse d'équipe : pièces de présentation partagées par les onglets
 * Bascule terrain / liste (alternative textuelle des vues sur terrain), sens d'attaque.
 * Aucun calcul : les composants lisent des valeurs déjà préparées.
 */

import React from 'react';
import { List, Map as MapIcon } from 'lucide-react';
import type { PitchOrientation } from '../Pitch';
import type { PitchMode } from './teamMemory';

/** Terrain ou liste : la liste donne les mêmes données en texte, lisible sur téléphone et au lecteur d'écran */
export const PitchModeSwitch: React.FC<{ mode: PitchMode; onChange: (m: PitchMode) => void; label: string }> = ({ mode, onChange, label }) => (
  <div className="sv-seg" role="group" aria-label={label}>
    {(['pitch', 'list'] as PitchMode[]).map(m => {
      const Icon = m === 'pitch' ? MapIcon : List;
      return (
        <button key={m} type="button" aria-pressed={mode === m} onClick={() => onChange(m)} className={`sv-seg-btn ${mode === m ? 'sv-seg-on' : ''}`}>
          <Icon className="w-3.5 h-3.5" aria-hidden />{m === 'pitch' ? 'Terrain' : 'Liste'}
        </button>
      );
    })}
  </div>
);

/** Sens d'attaque du terrain dessiné (vertical : vers le haut ; horizontal : vers la droite), en texte et en flèche */
export const attackLabel = (orientation: PitchOrientation): string =>
  orientation === 'vertical' ? 'Sens d\'attaque : vers le haut ↑' : 'Sens d\'attaque : vers la droite →';

export const AttackDirection: React.FC<{ orientation: PitchOrientation; className?: string }> = ({ orientation, className = '' }) => (
  <span className={`text-xs text-ink-3 ${className}`}>{attackLabel(orientation)}</span>
);
