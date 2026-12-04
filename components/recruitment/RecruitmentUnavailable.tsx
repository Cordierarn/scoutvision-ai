/**
 * ScoutVision - Recrutement indisponible pour ce compte
 *
 * À la place de la page quand la session du serveur ne donne pas la fonction `recruitment.use`. Confort
 * d'affichage : le serveur refuse lui-même le modèle de transfert et les valeurs de marché. Ce composant ne
 * lit aucune donnée et n'en demande aucune ; il ne montre ni besoin, ni candidat, ni valeur.
 * La phrase vient de `lockedMessage` : quand la fonction est retenue pour toutes les offres (`pending`), elle
 * dit « indisponible pour le moment » et aucun changement d'offre n'est proposé.
 */

import React from 'react';
import { ArrowRight, Lock } from 'lucide-react';
import { ACCOUNT_PATH } from '../../services/authService';
import { currentEntitlements, lockedMessage, scopeSummary } from '../../services/entitlements';

export const RecruitmentUnavailable: React.FC<{ onOpenTeamAnalysis?: () => void }> = ({ onOpenTeamAnalysis }) => {
  const e = currentEntitlements();
  const pending = !!e?.pending.includes('recruitment.use');
  const scope = scopeSummary(e);
  return (
    <div className="sv-analysis flex-1 animate-fade-in" data-recruit="unavailable">
      <div className="bg-surface border-b border-line px-4 sm:px-5 py-3">
        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-ink-3">Scouting</p>
        <h1 className="font-serif text-[22px] leading-7 font-medium text-ink tracking-[-0.01em]">Recrutement</h1>
      </div>
      <div className="p-4 sm:p-5">
        <section className="sv-panel max-w-2xl mx-auto px-5 py-6" aria-labelledby="recruitment-unavailable-title">
          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-md bg-raised border border-line flex items-center justify-center shrink-0"><Lock className="w-4 h-4 text-ink-3" aria-hidden /></span>
            <div className="min-w-0">
              <h2 id="recruitment-unavailable-title" className="text-sm font-semibold text-ink" role="status">{lockedMessage('Recrutement', e, 'recruitment.use')}</h2>
              <p className="text-xs text-ink-3 mt-1.5 leading-relaxed">
                {pending
                  ? 'Cette fonction n\'est ouverte dans aucune offre pour le moment : changer d\'offre ne la rend pas disponible.'
                  : 'Cette fonction ne fait pas partie de ce que votre compte reçoit.'}
              </p>
              <p className="text-xs text-ink-3 mt-1.5 leading-relaxed">Aucune donnée de recrutement n'est chargée sur cette page.</p>
            </div>
          </div>
          <dl className="mt-5 pt-4 border-t border-line grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-xs">
            <div>
              <dt className="font-semibold uppercase tracking-[0.06em] text-ink-3">Votre compte</dt>
              <dd className="mt-0.5 text-ink-2">{e ? <>Offre {e.label}{scope ? ` (${scope})` : ''}</> : 'Droits non précisés par le serveur'}</dd>
            </div>
            <div>
              <dt className="font-semibold uppercase tracking-[0.06em] text-ink-3">Reste disponible</dt>
              <dd className="mt-0.5 text-ink-2">Analyse d'équipe, base joueurs et fiches, selon votre offre.</dd>
            </div>
          </dl>
          <div className="mt-5 flex flex-wrap gap-2">
            {onOpenTeamAnalysis && (
              <button type="button" className="sv-btn sv-btn-secondary sv-btn-sm" onClick={onOpenTeamAnalysis}>
                Ouvrir l'Analyse d'équipe <ArrowRight className="w-3.5 h-3.5" aria-hidden />
              </button>
            )}
            <a className="sv-btn sv-btn-ghost sv-btn-sm" href={ACCOUNT_PATH}>Voir mon compte</a>
          </div>
        </section>
      </div>
    </div>
  );
};

export default RecruitmentUnavailable;
