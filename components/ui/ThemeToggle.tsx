/**
 * Tessera - bascule de thème (sombre / clair)
 * Bouton à deux états : le nom accessible dit l'action, aria-pressed dit l'état (thème clair actif).
 * Le changement est immédiat, sans rechargement ; la préférence est gardée sur l'appareil (theme/theme.ts).
 */
import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';

export const ThemeToggle: React.FC<{ className?: string; showLabel?: boolean; labelClassName?: string; iconClassName?: string }> = ({ className = '', showLabel = true, labelClassName = 'hidden lg:block', iconClassName = 'w-4 h-4 shrink-0' }) => {
  const { theme, toggleTheme } = useTheme();
  const light = theme === 'light';
  const Icon = light ? Moon : Sun;
  const label = light ? 'Thème sombre' : 'Thème clair';
  return (
    <button type="button" onClick={toggleTheme} aria-pressed={light} aria-label={`Passer au ${label.toLowerCase()}`} title={`Passer au ${label.toLowerCase()}`} className={className}>
      <Icon className={iconClassName} aria-hidden />
      {showLabel && <span className={labelClassName}>{label}</span>}
    </button>
  );
};
