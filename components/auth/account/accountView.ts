/**
 * Tessera - page du compte : mise en mots de ce que le serveur remet (statut, offre, quotas), sans React
 *
 * Rien n'est décidé ni calculé ici : statut, offre, limites, consommations et dates de remise à zéro viennent de
 * `/api/account/me` et de `/api/auth/session`. Une valeur absente ou illisible n'est pas affichée.
 */
import type { ClientEntitlements, ClientQuota } from '../../../services/entitlements';
import type { StatusTone, NoticeKind } from '../../ui/Notice';
import type { AccountMe } from './accountApi';

export type AccountStatus = NonNullable<AccountMe['status']>;

/** Libellé et ton de chaque statut de compte connu du serveur */
export const STATUS_VIEW: Record<AccountStatus, { label: string; tone: StatusTone }> = {
  unverified: { label: 'Adresse e-mail non confirmée', tone: 'warning' },
  pending: { label: 'En attente d\'activation', tone: 'pending' },
  active: { label: 'Actif', tone: 'positive' },
  suspended: { label: 'Suspendu', tone: 'negative' },
};

/** Statut retenu : celui du serveur ; absent, le compte est traité comme en attente (aucun accès présumé) */
export const statusOf = (me: Pick<AccountMe, 'status'>): AccountStatus => me.status ?? 'pending';

/** Message qui explique le statut du compte, s'il y en a un */
export function statusNotice(me: Pick<AccountMe, 'status' | 'mode'>): { kind: NoticeKind; text: string } | null {
  const status = statusOf(me);
  if (status === 'pending') return { kind: 'info', text: 'Votre compte est créé. L\'accès aux données football est ouvert après validation par l\'équipe.' };
  if (status === 'suspended') return { kind: 'error', text: 'Ce compte est suspendu : l\'accès à l\'application est fermé.' };
  if (status === 'active' && me.mode === 'supabase_test') return { kind: 'info', text: 'Comptes en phase d\'essai : l\'application reste accessible par la connexion habituelle.' };
  return null;
}

export interface QuotaLine {
  key: string;
  period: ClientQuota['period'];
  /** « Aujourd'hui », « Ce mois-ci » */
  label: string;
  /** « 17 sur 20 restantes » */
  valueText: string;
  used: number;
  limit: number;
  remaining: number;
  /** Limite atteinte */
  spent: boolean;
  /** « 5 décembre 2026 à 00:00 » (date remise par le serveur) ; null si elle ne se lit pas */
  resetsAt: string | null;
}

export interface QuotaGroup { id: string; label: string; lines: QuotaLine[] }

const PERIODS: Record<ClientQuota['period'], { label: string; order: number }> = { day: { label: 'Aujourd\'hui', order: 0 }, month: { label: 'Ce mois-ci', order: 1 } };

/** Date de remise à zéro remise par le serveur, à l'heure de la personne qui lit (ou du fuseau donné) */
export function formatReset(iso: string, timeZone?: string): string | null {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return null;
  return new Date(time).toLocaleString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', ...(timeZone ? { timeZone } : {}) });
}

/**
 * Quotas à afficher, groupés par ressource (« Analyses IA » : jour, puis mois). Comme avant la phase 5C.7, un quota
 * sans limite ou de limite nulle n'est pas affiché (offre sans la ressource), et le propriétaire n'a pas de quota.
 */
export function describeQuotas(plan: ClientEntitlements | null, opts: { timeZone?: string } = {}): QuotaGroup[] {
  if (!plan || plan.plan === 'owner' || !plan.quotas) return [];
  const groups: QuotaGroup[] = [];
  for (const q of plan.quotas) {
    if (q.limit === null || q.limit <= 0 || !PERIODS[q.period]) continue;
    const remaining = q.remaining ?? 0;
    let group = groups.find(g => g.id === q.id);
    if (!group) { group = { id: q.id, label: q.label, lines: [] }; groups.push(group); }
    group.lines.push({
      key: `${q.id}-${q.period}`, period: q.period, label: PERIODS[q.period].label,
      valueText: `${remaining.toLocaleString('fr-FR')} sur ${q.limit.toLocaleString('fr-FR')} restantes`,
      used: q.used, limit: q.limit, remaining, spent: remaining <= 0, resetsAt: formatReset(q.resetsAt, opts.timeZone),
    });
  }
  for (const g of groups) g.lines.sort((a, b) => PERIODS[a.period].order - PERIODS[b.period].order);
  return groups;
}

/** Titre de l'onglet du navigateur pour une page de connexion ou de compte */
export const documentTitle = (title: string) => `${title} · Tessera`;
