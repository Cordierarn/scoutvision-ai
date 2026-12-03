/**
 * Tessera - page du compte : abonnement (état, souscription, gestion, retour de paiement)
 *
 * N'affiche que ce que le serveur remet (`/api/billing/status`). Facturation désactivée côté serveur (404) :
 * la page garde son message habituel. Aucune donnée de paiement ne transite par cette page : la souscription et
 * la gestion se font chez Stripe (pages hébergées), ouvertes par une adresse créée par le serveur.
 */

import React, { useEffect, useRef, useState } from 'react';
import type { ClientEntitlements } from '../../../services/entitlements';
import { Notice } from './AuthShell';
import { accountApi, errorOf } from './accountApi';
import { type BillingStatus, describeBilling, parseBillingStatus, returnFlag, stripeRedirect } from './billingView';

const UNAVAILABLE = 'Le service de paiement est momentanément indisponible. Réessayez dans un instant.';
/** Après un retour de paiement : nouvelles lectures de l'état, le temps que Stripe confirme (bornées) */
const CONFIRM_ATTEMPTS = 5;
const CONFIRM_DELAY_MS = 2500;

export const BillingSection: React.FC<{ plan: ClientEntitlements | null; onChanged: () => void }> = ({ plan, onChanged }) => {
  // undefined : en cours de lecture ; null : facturation désactivée ou illisible
  const [status, setStatus] = useState<BillingStatus | null | undefined>(undefined);
  const [busy, setBusy] = useState<'checkout' | 'portal' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [returned, setReturned] = useState<'confirming' | 'confirmed' | 'waiting' | 'cancelled' | null>(null);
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
  const closed = plan && plan.plan !== 'owner' && plan.upgrade.eligible
    ? <Notice kind="info">L'offre {plan.upgrade.label} n'est pas encore ouverte à la souscription.</Notice> : null;
  if (status === null) return closed;
  const view = describeBilling(status);
  if (view.rows.length === 0 && !view.checkoutLabel && !view.manage) return closed;

  return (
    <section aria-label="Abonnement" className="pt-4 border-t border-line space-y-3">
      <h2 className="sv-label text-ink-3">Abonnement</h2>
      {returned === 'confirming' && <Notice kind="info">Paiement en cours de confirmation…</Notice>}
      {returned === 'confirmed' && <Notice kind="success">Abonnement confirmé : l'offre {status.subscription?.planLabel ?? status.offer.label} est ouverte.</Notice>}
      {returned === 'waiting' && <Notice kind="info">Le paiement n'est pas encore confirmé. Rechargez cette page dans un instant : l'offre s'ouvre dès la confirmation.</Notice>}
      {returned === 'cancelled' && <Notice kind="info">Souscription abandonnée : votre offre n'a pas changé.</Notice>}
      {view.rows.length > 0 && (
        <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-2 text-[13px]">
          {view.rows.map(row => <React.Fragment key={row.label}><dt className="text-ink-3">{row.label}</dt><dd className="text-ink">{row.value}</dd></React.Fragment>)}
        </dl>
      )}
      {view.notices.map(n => <Notice key={n.text} kind={n.kind}>{n.text}</Notice>)}
      {error && <Notice kind="error">{error}</Notice>}
      {view.checkoutLabel && (
        <button type="button" disabled={!!busy} aria-busy={busy === 'checkout'} onClick={() => void open('checkout')} className="sv-btn sv-btn-primary w-full min-h-10 py-2 text-[14px]">
          {busy === 'checkout' ? 'Ouverture du paiement…' : view.checkoutLabel}
        </button>
      )}
      {view.manage && (
        <button type="button" disabled={!!busy} aria-busy={busy === 'portal'} onClick={() => void open('portal')} className="sv-btn sv-btn-secondary w-full h-10 text-[14px]">
          {busy === 'portal' ? 'Ouverture…' : 'Gérer l\'abonnement'}
        </button>
      )}
      <p role="status" className="sr-only">{busy === 'checkout' ? 'Ouverture du paiement…' : busy === 'portal' ? 'Ouverture de la gestion de l\'abonnement…' : ''}</p>
    </section>
  );
};
