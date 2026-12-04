/**
 * ScoutVision - Recrutement : entonnoir déterministe de la recherche (comptes réels, aucune
 * estimation), exclusions faute de donnée à part
 */

import React from 'react';
import { ArrowRight } from 'lucide-react';
import { CandidateFunnel } from '../../utils/recruitment';
import { HelpTip } from '../ui/Popover';
import { INTEGER } from './shared';

const FunnelLine: React.FC<{ funnel: CandidateFunnel; hasMarket: boolean; className?: string }> = ({ funnel: f, hasMarket, className = '' }) => {
  const steps: [number, string][] = [
    [f.pool, 'joueurs'],
    [f.position, 'au poste'],
    [f.minutes, 'minutes'],
    [f.age, 'âge'],
    [f.leagues, 'championnats'],
    ...(hasMarket ? [[f.budget, 'budget'], [f.contract, 'contrat']] as [number, string][] : []),
    [f.projectable, 'projetables'],
  ];
  const excluded: [number, string, string][] = ([
    [f.insufficientData, 'données insuffisantes', 'Aucune métrique du rôle renseignée : indice non projetable. Ce n\'est pas un indice nul.'],
    [f.valueUnknown, 'valeur inconnue', 'Sans valeur Transfermarkt connue : exclus tant qu\'un budget est fixé (« garder les valeurs inconnues » les réintègre).'],
    [f.contractUnknown, 'contrat inconnu', 'Sans date de fin de contrat connue : exclus tant qu\'une échéance est fixée.'],
    [f.ageUnknown, 'âge inconnu', 'Sans âge connu : exclus quand la tranche d\'âge est restreinte.'],
    [f.modelUnavailable, 'modèle indisponible', 'Le filtre « niveau inférieur » demande le modèle de transfert, absent.'],
  ] as [number, string, string][]).filter(([n]) => n > 0);
  return (
    <div className={`text-xs text-ink-3 ${className}`}>
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1" aria-label="Entonnoir de sélection">
        {steps.map(([n, label], i) => (
          <li key={label} className="inline-flex items-center gap-1.5 whitespace-nowrap">
            {i > 0 && <ArrowRight className="w-3 h-3 text-ink-3" aria-hidden />}
            <span><span className={`num font-semibold ${i === steps.length - 1 ? 'text-ink' : 'text-ink-2'}`}>{INTEGER.format(n)}</span> {label}</span>
          </li>
        ))}
      </ol>
      {excluded.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs">
          <span className="text-ink-3">Exclus faute de donnée :</span>
          {excluded.map(([n, label, tip]) => (
            <span key={label} className="inline-flex items-center gap-1"><span className="num text-ink-2">{INTEGER.format(n)}</span> {label} <HelpTip text={tip} label={label} /></span>
          ))}
        </p>
      )}
    </div>
  );
};

export default FunnelLine;
