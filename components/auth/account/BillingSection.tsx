/**
 * Tessera - page du compte : abonnement (état, souscription, gestion, retour de paiement)
 *
 * N'affiche que ce que le serveur remet (`/api/billing/status`). Facturation désactivée côté serveur (404) :
 * la page garde son message habituel. Aucune donnée de paiement ne transite par cette page : la souscription et
 * la gestion se font chez Stripe (pages hébergées), ouvertes par une adresse créée par le serveur.
 *
 * `BillingSection` lit l'état et suit le retour de paiement ; `BillingView` ne fait qu'afficher un état donné
 * (rendu testé sans navigateur). Le statut de l'abonnement est un badge : signe et libellé du serveur.
 */

import React, { useEffect, useRef, useState } from 'react';
import type { ClientEntitlements } from '../../../services/entitlements';
import { Button } from '../../ui/Button';
import { Notice, StatusBadge } from '../../ui/Notice';
import { AccountSection } from './AuthShell';
import { accountApi, errorOf } from './accountApi';
import { type BillingStatus, billingState, describeBilling, parseBillingStatus, returnFlag, stripeRedirect } from './billingView';

const UNAVAILABLE = 'Le service de paiement est momentanément indisponible. Réessayez dans un instant.';
/** Après un retour de paiement : nouvelles lectures de l'état, le temps que Stripe confirme (bornées) */
const CONFIRM_ATTEMPTS = 5;
const CONFIRM_DELAY_MS = 2500;

export type BillingReturn = 'confirming' | 'confirmed' | 'waiting' | 'cancelled' | null;

/** Message affiché quand la souscription n'est pas ouverte (facturation désactivée) et que l'offre peut évoluer */
const closedNotice = (plan: ClientEntitlements | null) => (plan && plan.plan !== 'owner' && plan.upgrade.eligible
  ? <AccountSection title="Abonnement"><Notice kind="info">L'offre {plan.upgrade.label} n'est pas encore ouverte à la souscription.</Notice></AccountSection> : null);

/** Abonnement tel que le serveur le décrit : statut, échéances, messages, actions */
export const BillingView: React.FC<{
  status: BillingStatus | null;
  plan: ClientEntitlements | null;
  returned?: BillingReturn;
  error?: string | null;
  busy?: 'checkout' | 'portal' | null;
  onOpen?: (kind: 'checkout' | 'portal') => void;
  timeZone?: string;
}> = ({ status, plan, returned = null, error = null, busy = null, onOpen, timeZone }) => {
  if (status === null) return closedNotice(plan);
  const view = describeBilling(status, { timeZone });
  if (view.rows.length === 0 && !view.checkoutLabel && !view.manage) return closedNotice(plan);
  const state = billingState(status);
  return (
    <AccountSection title="Abonnement" aside={state && <StatusBadge tone={state.tone}>{state.label}{state.detail ? `, ${state.detail}` : ''}</StatusBadge>}>
      <div className="space-y-3">
        {returned === 'confirming' && <Notice kind="info">Paiement en cours de confirmation…</Notice>}
        {returned === 'confirmed' && <Notice kind="success">Abonnement confirmé : l'offre {status.subscription?.planLabel ?? status.offer.label} est ouverte.</Notice>}
        {returned === 'waiting' && <Notice kind="info">Le paiement n'est pas encore confirmé. Rechargez cette page dans un instant : l'offre s'ouvre dès la confirmation.</Notice>}
        {returned === 'cancelled' && <Notice kind="info">Souscription abandonnée : votre offre n'a pas changé.</Notice>}
        {view.rows.length > 0 && (
          <dl className="space-y-3">
            {view.rows.map((row, i) => (
              <div key={row.label} className="grid grid-cols-1 gap-x-4 gap-y-1 text-[13px] sm:grid-cols-[9rem,1fr] sm:items-center">
                {/* Première ligne : l'offre de l'abonnement ; son statut est le badge du titre */}
                <dt className="text-ink-3">{i === 0 && state ? 'Offre' : row.label}</dt>
                <dd className={`text-ink ${i === 0 && state ? 'font-medium' : ''}`}>{i === 0 && state ? state.plan : row.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {view.notices.map(n => <Notice key={n.text} kind={n.kind}>{n.text}</Notice>)}
        {error && <Notice kind="error">{error}</Notice>}
        {(view.checkoutLabel || view.manage) && (
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {view.checkoutLabel && (
              <Button variant="primary" loading={busy === 'checkout'} loadingLabel="Ouverture du paiement…" disabled={busy === 'portal'} onClick={() => onOpen?.('checkout')}
                className="h-auto min-h-10 py-2 text-[14px] whitespace-normal">{view.checkoutLabel}</Button>
            )}
            {view.manage && (
              <Button variant="secondary" loading={busy === 'portal'} loadingLabel="Ouverture…" disabled={busy === 'checkout'} onClick={() => onOpen?.('portal')}
                className="h-10 text-[14px]">Gérer l'abonnement</Button>
            )}
          </div>
        )}
        <p role="status" className="sr-only">{busy === 'checkout' ? 'Ouverture du paiement…' : busy === 'portal' ? 'Ouverture de la gestion de l\'abonnement…' : ''}</p>
      </div>
    </AccountSection>
  );
};

export const BillingSection: React.FC<{ plan: ClientEntitlements | null; onChanged: () => void }> = ({ plan, onChanged }) => {
  // undefined : en cours de lecture ; null : facturation désactivée ou illisible
  const [status, setStatus] = useState<BillingStatus | null | undefined>(undefined);
  const [busy, setBusy] = useState<'checkout' | 'portal' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [returned, setReturned] = useState<BillingReturn>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const flag = returnFlag(window.location.search);
    // Le signal de retour est retiré de l'adresse : recharger la page ne relance rien
    if (flag) window.history.replaceState(null, '', window.location.pathname);
    void (async () => {
      const first = await accountApi.billingStatus();
      if (!alive.current) return;
      const parsed = first.ok ? parseBillingStatus(first.data) : null;
      setStatus(parsed);
      if (!parsed || !flag) return;
      if (flag === 'annule') { setReturned('cancelled'); return; }
      setReturned('confirming');
      for (let attempt = 0; attempt < CONFIRM_ATTEMPTS && alive.current; attempt++) {
        const r = await accountApi.billingSync();
        if (!alive.current) return;
        const fresh = r.ok ? parseBillingStatus(r.data) : null;
        if (fresh) setStatus(fresh);
        if (fresh?.subscription?.access) { setReturned('confirmed'); onChanged(); return; }
        if (r.status === 429) break;
        await new Promise(resolve => setTimeout(resolve, CONFIRM_DELAY_MS));
      }
      if (alive.current) setReturned('waiting');
    })();
    return () => { alive.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open = async (kind: 'checkout' | 'portal') => {
    if (busy) return;
    setBusy(kind); setError(null);
    const r = kind === 'checkout' ? await accountApi.billingCheckout() : await accountApi.billingPortal();
    const url = r.ok ? stripeRedirect(r.data.url, kind) : null;
    if (url) { window.location.assign(url); return; }
    setBusy(null);
    setError(r.ok ? UNAVAILABLE : errorOf(r, UNAVAILABLE));
    // Un refus (abonnement déjà en cours, offre déjà attribuée) : l'état affiché est relu
    if (!r.ok && r.status === 409) void accountApi.billingStatus().then(s => { if (alive.current && s.ok) setStatus(parseBillingStatus(s.data)); });
  };

  if (status === undefined) return null;
  return <BillingView status={status} plan={plan} returned={returned} error={error} busy={busy} onOpen={kind => void open(kind)} />;
};
