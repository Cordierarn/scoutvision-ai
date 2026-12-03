/**
 * Fonction absente de l'offre du compte : mention à la place d'une action, panneau à la place d'une vue.
 * Confort d'affichage seulement : le serveur refuse lui-même ce que l'offre ne permet pas (server/entitlements).
 */
import React from 'react';
import { Lock } from 'lucide-react';
import { ACCOUNT_PATH } from '../../services/authService';
import { type CustomerFeatureId, currentEntitlements, lockedMessage, scopeSummary } from '../../services/entitlements';
import { EmptyState } from './index';

/** À la place d'un bouton : phrase complète pour les lecteurs d'écran et en infobulle, libellé court dès `sm` */
export const PlanLockNote: React.FC<{ label: string; className?: string }> = ({ label, className = '' }) => {
  const e = currentEntitlements();
  const message = lockedMessage(label, e);
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs text-ink-3 whitespace-nowrap ${className}`} title={message}>
      <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden />
      <span className="sr-only">{message}</span>
      <span aria-hidden className="hidden sm:inline">{label}{e?.upgrade.label ? ` : offre ${e.upgrade.label}` : ' indisponible'}</span>
    </span>
  );
};

/** À la place d'une vue entière */
export const PlanLockedView: React.FC<{ label: string; feature?: CustomerFeatureId }> = ({ label, feature }) => {
  const e = currentEntitlements();
  const scope = scopeSummary(e);
  return (
    <div className="flex-1 flex items-center justify-center p-6">
      <EmptyState icon={Lock} title={lockedMessage(label, e, feature)}>
        {e && <p>Votre offre : {e.label}{scope ? ` (${scope})` : ''}.</p>}
        <p className="mt-2"><a className="text-accent hover:underline" href={ACCOUNT_PATH}>Voir mon compte</a></p>
      </EmptyState>
    </div>
  );
};
