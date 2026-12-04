/**
 * Tessera - message d'état (erreur, réussite, attention, information) et badge de statut
 *
 * Source adaptée : shadcn/ui, `apps/v4/registry/bases/radix/ui/alert.tsx` (MIT) : un bloc `Alert` avec titre,
 * description et action. Le thème shadcn n'est pas repris : bordure, fond et signes viennent des jetons Tessera.
 * Les états eux-mêmes (erreur de formulaire, confirmation, retour de chargement) suivent les guides « alert banner »
 * et « callout » de ui-pattern-atlas (MIT).
 *
 * Chaque ton porte un signe et un texte : la couleur ne dit jamais seule l'état (règle de la marque). Une erreur est
 * annoncée tout de suite (`role="alert"`), les autres messages poliment (`role="status"`).
 */
import React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, CircleDashed, Info, XCircle } from 'lucide-react';

export type NoticeKind = 'error' | 'success' | 'warning' | 'info';

const NOTICE: Record<NoticeKind, { box: string; icon: React.ElementType; ink: string }> = {
  error: { box: 'border-neg/40 bg-neg/10', icon: AlertCircle, ink: 'text-neg' },
  success: { box: 'border-pos/40 bg-pos/10', icon: CheckCircle2, ink: 'text-pos' },
  warning: { box: 'border-warn/40 bg-warn/10', icon: AlertTriangle, ink: 'text-warn' },
  info: { box: 'border-line-strong bg-raised', icon: Info, ink: 'text-ink-3' },
};

export const Notice: React.FC<{ kind: NoticeKind; id?: string; title?: string; action?: React.ReactNode; children: React.ReactNode }> = ({ kind, id, title, action, children }) => {
  const { box, icon: Icon, ink } = NOTICE[kind];
  return (
    <div id={id} role={kind === 'error' ? 'alert' : 'status'} data-notice={kind} className={`flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-[13px] leading-relaxed text-ink ${box}`}>
      <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${ink}`} aria-hidden />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        <div>{children}</div>
        {action && <div className="mt-2">{action}</div>}
      </div>
    </div>
  );
};

export type StatusTone = 'positive' | 'warning' | 'negative' | 'pending' | 'neutral';

const BADGE: Record<StatusTone, { box: string; icon: React.ElementType; ink: string }> = {
  positive: { box: 'border-pos/50', icon: CheckCircle2, ink: 'text-pos' },
  warning: { box: 'border-warn/50', icon: AlertTriangle, ink: 'text-warn' },
  negative: { box: 'border-neg/50', icon: XCircle, ink: 'text-neg' },
  pending: { box: 'border-line-strong', icon: CircleDashed, ink: 'text-ink-3' },
  neutral: { box: 'border-line-strong', icon: Info, ink: 'text-ink-3' },
};

/** Statut d'un compte ou d'un abonnement : un signe par ton et le libellé remis par le serveur, en encre lisible */
export const StatusBadge: React.FC<{ tone: StatusTone; children: React.ReactNode }> = ({ tone, children }) => {
  const { box, icon: Icon, ink } = BADGE[tone];
  return (
    <span data-status={tone} className={`inline-flex items-center gap-1.5 min-h-6 px-2 rounded-md border bg-raised text-xs font-medium text-ink ${box}`}>
      <Icon className={`w-3.5 h-3.5 shrink-0 ${ink}`} aria-hidden />
      {children}
    </span>
  );
};
