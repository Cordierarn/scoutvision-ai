/**
 * Tessera - facturation côté navigateur : lecture de l'état remis par le serveur et mise en mots (sans React)
 *
 * Le navigateur ne décide de rien : ni prix, ni offre, ni droits. Il affiche l'état que le serveur a lu chez
 * Stripe (`/api/billing/status`) et suit l'adresse de paiement ou de portail que le serveur lui remet, après
 * avoir vérifié qu'elle mène bien chez Stripe. Le retour de paiement (`?paiement=succes`) n'est qu'un signal pour
 * redemander l'état au serveur, jamais une preuve.
 */

export interface BillingSubscriptionView {
  status: string;
  statusLabel: string;
  plan: string | null;
  planLabel: string | null;
  access: boolean;
  accessUntil: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  cancelAt: string | null;
}

export interface BillingPrice { amount: number; currency: string; interval: string; intervalCount: number }

export interface BillingStatus {
  mode: 'test';
  available: boolean;
  subscription: BillingSubscriptionView | null;
  canCheckout: boolean;
  canManage: boolean;
  offer: { plan: string; label: string; price: BillingPrice | null };
}

const text = (v: unknown, max = 80) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);
const day = (v: unknown) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);

/** État de facturation remis par le serveur ; null si la réponse n'a pas la forme attendue (rien n'est alors affiché) */
export function parseBillingStatus(raw: unknown): BillingStatus | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || r.enabled !== true || r.mode !== 'test') return null;
  const offer = r.offer as Record<string, unknown> | null;
  const label = text(offer?.label);
  const plan = text(offer?.plan);
  if (!offer || !label || !plan) return null;
  const p = offer.price as Record<string, unknown> | null;
  const price = p && typeof p.amount === 'number' && Number.isFinite(p.amount) && p.amount >= 0 && /^[a-z]{3}$/i.test(String(p.currency)) && text(p.interval, 12)
    ? { amount: p.amount, currency: String(p.currency), interval: String(p.interval), intervalCount: typeof p.intervalCount === 'number' && p.intervalCount >= 1 ? p.intervalCount : 1 }
    : null;
  const s = r.subscription as Record<string, unknown> | null;
  const status = text(s?.status, 32);
  const subscription = s && status ? {
    status, statusLabel: text(s.statusLabel) ?? 'État inconnu', plan: text(s.plan, 32), planLabel: text(s.planLabel),
    access: s.access === true, accessUntil: day(s.accessUntil), currentPeriodEnd: day(s.currentPeriodEnd), cancelAtPeriodEnd: s.cancelAtPeriodEnd === true, cancelAt: day(s.cancelAt),
  } : null;
  return { mode: 'test', available: r.available === true, subscription, canCheckout: r.canCheckout === true, canManage: r.canManage === true, offer: { plan, label, price } };
}

const INTERVALS: Record<string, [string, string]> = { day: ['jour', 'jours'], week: ['semaine', 'semaines'], month: ['mois', 'mois'], year: ['an', 'ans'] };

/** « 49 € par mois » ; null si le prix ne se lit pas */
export function formatPrice(price: BillingPrice | null): string | null {
  if (!price || !INTERVALS[price.interval]) return null;
  try {
    const amount = (price.amount / 100).toLocaleString('fr-FR', { style: 'currency', currency: price.currency.toUpperCase(), minimumFractionDigits: price.amount % 100 === 0 ? 0 : 2 });
    const [one, many] = INTERVALS[price.interval];
    return price.intervalCount === 1 ? `${amount} par ${one}` : `${amount} tous les ${price.intervalCount.toLocaleString('fr-FR')} ${many}`;
  } catch { return null; }
}

export function formatDay(iso: string | null, timeZone?: string): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', ...(timeZone ? { timeZone } : {}) });
}

const STRIPE_HOSTS = { checkout: 'checkout.stripe.com', portal: 'billing.stripe.com' } as const;

/** Adresse de redirection remise par le serveur : suivie seulement si elle mène chez Stripe, en https */
export function stripeRedirect(url: unknown, kind: keyof typeof STRIPE_HOSTS): string | null {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === STRIPE_HOSTS[kind] && !u.username && !u.password ? u.toString() : null;
  } catch { return null; }
}

/** Signal de retour de la page de paiement (jamais une preuve de paiement) */
export function returnFlag(search: string): 'succes' | 'annule' | null {
  const value = new URLSearchParams(search).get('paiement');
  return value === 'succes' || value === 'annule' ? value : null;
}

export interface BillingNotice { kind: 'error' | 'info' | 'success'; text: string }
export interface BillingDescription {
  rows: { label: string; value: string }[];
  notices: BillingNotice[];
  /** Libellé du bouton de souscription ; null : pas de souscription possible */
  checkoutLabel: string | null;
  manage: boolean;
}

/** Ce que la page du compte affiche pour un état de facturation */
export function describeBilling(status: BillingStatus, opts: { timeZone?: string } = {}): BillingDescription {
  const rows: BillingDescription['rows'] = [];
  const notices: BillingNotice[] = [];
  const sub = status.subscription;
  const date = (iso: string | null) => formatDay(iso, opts.timeZone);
  if (sub) {
    const offer = sub.planLabel ?? status.offer.label;
    rows.push({ label: 'Abonnement', value: `${sub.planLabel ?? 'Offre non reconnue'} · ${sub.statusLabel}` });
    const until = date(sub.accessUntil);
    if (sub.status === 'active' || sub.status === 'trialing') {
      const end = date(sub.cancelAt);
      if (!sub.access) notices.push({ kind: 'info', text: 'L\'état de l\'abonnement est en cours de vérification : l\'offre n\'est pas ouverte pour le moment.' });
      else if (sub.cancelAtPeriodEnd || end) {
        rows.push({ label: 'Fin de l\'abonnement', value: end ?? until ?? '–' });
        notices.push({ kind: 'info', text: `Résiliation programmée : l'offre ${offer} reste ouverte jusqu'au ${end ?? until ?? 'terme de la période'}.` });
      } else rows.push({ label: sub.status === 'trialing' ? 'Fin de l\'essai' : 'Prochaine échéance', value: date(sub.currentPeriodEnd) ?? '–' });
    } else if (sub.status === 'past_due') {
      notices.push({ kind: 'error', text: sub.access && until
        ? `Le dernier paiement a échoué. Mettez à jour votre moyen de paiement : l'offre ${offer} reste ouverte jusqu'au ${until}.`
        : `Le dernier paiement a échoué : l'offre ${offer} est fermée. Mettez à jour votre moyen de paiement pour la rouvrir.` });
    } else if (sub.status === 'unpaid') notices.push({ kind: 'error', text: `Abonnement impayé : l'offre ${offer} est fermée. Réglez la facture depuis « Gérer l'abonnement ».` });
    else if (sub.status === 'incomplete') notices.push({ kind: 'info', text: 'Le paiement de la souscription n\'est pas finalisé : l\'offre n\'est pas encore ouverte.' });
    else if (sub.status === 'paused') notices.push({ kind: 'info', text: 'Abonnement en pause : l\'offre est fermée jusqu\'à sa reprise.' });
    else if (sub.status !== 'canceled' && sub.status !== 'incomplete_expired') notices.push({ kind: 'info', text: 'État de l\'abonnement non reconnu : aucun droit n\'est ouvert. Contactez l\'équipe.' });
  }
  const price = formatPrice(status.offer.price);
  const checkoutLabel = status.canCheckout ? `Passer à l'offre ${status.offer.label}${price ? ` (${price})` : ''}` : null;
  if (checkoutLabel || sub) notices.push({ kind: 'info', text: 'Mode essai : aucun paiement réel n\'est encaissé.' });
  return { rows, notices, checkoutLabel, manage: status.canManage };
}

export type BillingTone = 'positive' | 'warning' | 'negative' | 'pending' | 'neutral';
export interface BillingState {
  /** Offre de l'abonnement, telle que le serveur la nomme */
  plan: string;
  /** Libellé du statut remis par le serveur (« Actif », « Paiement en retard »…) */
  label: string;
  /** Précision que le serveur remet à part du statut : résiliation programmée d'un abonnement encore ouvert */
  detail: string | null;
  tone: BillingTone;
}

/**
 * Statut de l'abonnement pour le badge de la page du compte ; null sans abonnement. Le libellé est celui du serveur ;
 * le ton ne sert qu'au signe qui l'accompagne (il n'ouvre ni ne ferme aucun droit) et se lit dans les seuls champs
 * remis par le serveur : statut, accès ouvert ou non, résiliation programmée.
 */
export function billingState(status: BillingStatus): BillingState | null {
  const sub = status.subscription;
  if (!sub) return null;
  const tone: BillingTone = sub.status === 'active' || sub.status === 'trialing'
    ? (!sub.access ? 'pending' : sub.cancelAtPeriodEnd || sub.cancelAt ? 'warning' : 'positive')
    : sub.status === 'past_due' ? (sub.access ? 'warning' : 'negative')
      : sub.status === 'unpaid' ? 'negative'
        : sub.status === 'incomplete' || sub.status === 'paused' ? 'pending' : 'neutral';
  const ending = (sub.status === 'active' || sub.status === 'trialing') && sub.access && (sub.cancelAtPeriodEnd || !!sub.cancelAt);
  return { plan: sub.planLabel ?? 'Offre non reconnue', label: sub.statusLabel, detail: ending ? 'résiliation programmée' : null, tone };
}
