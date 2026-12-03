/**
 * Tessera - administration des comptes (ligne de commande, opérateur avec accès à la base)
 *
 *   node dist-server/admin.js show <e-mail | uuid>          compte, statut, propriétaire (lecture seule)
 *   node dist-server/admin.js activate <uuid>               accès à l'application (adresse confirmée exigée)
 *   node dist-server/admin.js suspend <uuid>                plus aucun accès
 *   node dist-server/admin.js pending <uuid>                retour « en attente »
 *   node dist-server/admin.js grant-owner <uuid> --by <nom> [--note <texte>]
 *   node dist-server/admin.js revoke-owner <uuid>
 *   node dist-server/admin.js plan <uuid> <free|pro> --by <nom> [--until <AAAA-MM-JJ>] [--note <texte>]
 *   node dist-server/admin.js plan-clear <uuid>             retour à l'offre par défaut
 *   node dist-server/admin.js billing <uuid>                client Stripe et abonnements synchronisés (lecture seule)
 *   node dist-server/admin.js billing-sync <uuid>           relit l'état du compte chez Stripe
 *   node dist-server/admin.js billing-reconcile <stale|all> relit les abonnements échus, ou tous
 *   node dist-server/admin.js billing-check stripe          contrôle du réglage (clé d'essai, prix), sans rien modifier
 *   node dist-server/admin.js billing-unlink <uuid>         délie le compte de son client Stripe (abonnements terminés seulement)
 *
 * Sur Heroku : `heroku run node dist-server/admin.js …`. Tout ce qui donne des droits se désigne par l'uuid du
 * compte Supabase Auth (lu avec `show`), jamais par un e-mail ou un nom. Un seul propriétaire au plus.
 * Aucune valeur sensible n'est affichée.
 */

import { loadSaasConfig } from '../config';
import { createDatabase, describeDbError, type Sql } from '../db/client';
import { AdminError, type AdminUser, adminFindUser, adminGrantOwner, adminRevokeOwner, adminSetStatus } from './store';
import { type AdminPlan, adminClearPlan, adminPlanOf, adminSetPlan } from '../entitlements/admin';
import { UUID_PATTERN } from './store';
import type { BillingConfig } from '../config';
import { accessUntil, statusLabel } from '../billing/policy';
import { createBillingService, type BillingService } from '../billing/service';
import { adminBillingOf, adminUnlinkBilling, postgresBillingStore, type StoredSubscription } from '../billing/store';
import { GatewayError, createStripeGateway, type BillingGateway } from '../billing/stripeGateway';

/** Facturation vue par l'outil : absente si TESSERA_BILLING n'est pas actif et complet */
export interface AdminBilling {
  config: BillingConfig;
  gateway: BillingGateway;
  service: Pick<BillingService, 'syncCustomer' | 'reconcile'>;
}

const day = (t: number | null) => (t === null ? '–' : new Date(t).toISOString().slice(0, 10));
const describeSubscription = (s: StoredSubscription, now: number) => {
  const until = accessUntil(s, now);
  return `  ${s.id}  ${s.livemode ? 'RÉEL' : 'essai'}  ${statusLabel(s.status)} (${s.status})  offre ${s.plan ?? 'inconnue'}  période ${day(s.currentPeriodStart)} → ${day(s.currentPeriodEnd)}`
    + `${s.cancelAtPeriodEnd ? '  résiliation en fin de période' : ''}  droits ${until === null ? 'aucun' : `jusqu'au ${day(until)}`}  lu le ${day(s.syncedAt)}`;
};

const BILLING_OFF = 'Facturation inactive (TESSERA_BILLING=test et réglage Stripe complet requis).';

/** Contrôle du réglage Stripe sans rien modifier : mode de la clé, prix de l'offre ; renvoie le code de sortie */
async function billingCheck(billing: AdminBilling, log: (m: string) => void): Promise<number> {
  let ok = true;
  const line = (good: boolean, text: string) => { ok = ok && good; log(`${good ? 'OK ' : 'KO '} ${text}`); };
  try {
    const live = await billing.gateway.livemode();
    line(!live, live ? 'la clé atteint le mode RÉEL de Stripe : refusé' : 'clé Stripe en mode essai');
    const price = await billing.gateway.price(billing.config.prices.pro);
    line(!price.livemode, 'prix de l\'offre Pro en mode essai');
    line(price.active, 'prix actif');
    line(price.interval === 'month' && price.intervalCount === 1, `prix récurrent mensuel (${price.interval ?? 'non récurrent'})`);
    line(price.unitAmount !== null, `montant fixe : ${price.unitAmount === null ? '–' : (price.unitAmount / 100).toLocaleString('fr-FR', { style: 'currency', currency: price.currency.toUpperCase() })}`);
    log(`    comptes autorisés à souscrire : ${billing.config.testAccounts.length} ; retours de paiement vers ${billing.config.publicOrigin}/compte ; webhook : ${billing.config.publicOrigin}/api/billing/webhook`);
  } catch (error) {
    line(false, error instanceof GatewayError ? `Stripe : ${error.kind} (${error.code})` : 'contrôle interrompu');
  }
  return ok ? 0 : 1;
}

const USAGE = 'Usage : admin.js show <e-mail|uuid> | activate <uuid> | suspend <uuid> | pending <uuid> | grant-owner <uuid> --by <nom> [--note <texte>] | revoke-owner <uuid> | plan <uuid> <free|pro> --by <nom> [--until <AAAA-MM-JJ>] [--note <texte>] | plan-clear <uuid> | billing <uuid> | billing-sync <uuid> | billing-reconcile <stale|all> | billing-check stripe | billing-unlink <uuid>';

const describePlan = (p: AdminPlan) => `offre ${p.label}${p.assigned
  ? ` (attribuée : ${p.assigned.plan}, source ${p.assigned.source}, ${p.assigned.validUntil ? `jusqu'au ${p.assigned.validUntil.slice(0, 10)}` : 'sans échéance'}, par ${p.assigned.assignedBy})`
  : p.effective === 'owner' ? ' (hors offres)' : ' (par défaut, aucune attribution)'}  analyses IA : ${p.usage.day} aujourd'hui, ${p.usage.month} ce mois-ci`;

const describe = (u: AdminUser) => `${u.id}  ${u.email}  adresse ${u.emailConfirmed ? 'confirmée' : 'NON confirmée'}  statut ${u.status ?? 'sans profil'}${u.owner ? '  PROPRIÉTAIRE' : ''}  créé ${u.createdAt.slice(0, 10)}`;

function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

/** Exécute une commande ; renvoie le code de sortie */
export async function runAdmin(sql: Sql, args: string[], log: (m: string) => void, deps: { billing?: AdminBilling; now?: () => number } = {}): Promise<number> {
  const [command, target] = args;
  if (!command || !target) { log(USAGE); return 2; }
  const now = deps.now ?? (() => Date.now());
  try {
    switch (command) {
      case 'billing': {
        if (!UUID_PATTERN.test(target)) throw new AdminError('Identifiant de compte invalide (uuid attendu).');
        const view = await adminBillingOf(sql, target);
        if (view.customers.length === 0) { log('Aucun client Stripe pour ce compte.'); return 0; }
        view.customers.forEach(c => log(`Client Stripe ${c.stripeCustomerId} (${c.livemode ? 'RÉEL' : 'essai'})`));
        if (view.subscriptions.length === 0) log('  aucun abonnement synchronisé');
        view.subscriptions.forEach(s => log(describeSubscription(s, now())));
        return 0;
      }
      case 'billing-sync': {
        if (!deps.billing) { log(BILLING_OFF); return 1; }
        if (!UUID_PATTERN.test(target)) throw new AdminError('Identifiant de compte invalide (uuid attendu).');
        const customer = await postgresBillingStore(sql).customerOf(target, false);
        if (!customer) { log('Aucun client Stripe pour ce compte.'); return 1; }
        try {
          const subs = await deps.billing.service.syncCustomer(customer);
          log(`État relu chez Stripe : ${subs.length} abonnement(s).`);
          subs.forEach(s => log(describeSubscription(s, now())));
          return 0;
        } catch (error) {
          if (!(error instanceof GatewayError)) throw error;
          log(`Échec : Stripe ${error.kind} (${error.code}).`);
          return 1;
        }
      }
      case 'billing-reconcile': {
        if (!deps.billing) { log(BILLING_OFF); return 1; }
        if (target !== 'stale' && target !== 'all') { log(USAGE); return 2; }
        const result = await deps.billing.service.reconcile(target);
        log(`Rapprochement : ${result.checked} client(s) relu(s), ${result.failed} échec(s).`);
        return result.failed > 0 ? 1 : 0;
      }
      case 'billing-check': {
        if (!deps.billing) { log(BILLING_OFF); return 1; }
        return await billingCheck(deps.billing, log);
      }
      case 'billing-unlink': {
        if (!UUID_PATTERN.test(target)) throw new AdminError('Identifiant de compte invalide (uuid attendu).');
        const result = await adminUnlinkBilling(sql, target);
        if ('blockedBy' in result) { log(`Refusé : abonnement(s) non terminé(s) (${result.blockedBy.join(', ')}). Résilier d'abord chez Stripe, puis relancer billing-sync.`); return 1; }
        log(result.unlinked > 0 ? `Compte délié de ${result.unlinked} client(s) Stripe.` : 'Ce compte n\'avait pas de client Stripe.');
        return 0;
      }
      case 'show': {
        const user = await adminFindUser(sql, target);
        log(user ? describe(user) : 'Compte introuvable.');
        if (user) log(`  ${describePlan(await adminPlanOf(sql, user.id))}`);
        return user ? 0 : 1;
      }
      case 'plan': {
        const plan = args[2];
        const by = option(args, '--by');
        if (!plan || plan.startsWith('--')) { log(USAGE); return 2; }
        if (!by) { log('--by <nom> obligatoire (qui attribue l\'offre).'); return 2; }
        const until = option(args, '--until');
        const note = option(args, '--note');
        log(`Offre attribuée : ${describePlan(await adminSetPlan(sql, target, plan, { by, ...(until ? { until } : {}), ...(note ? { note } : {}) }))}`);
        return 0;
      }
      case 'plan-clear':
        log(await adminClearPlan(sql, target) ? 'Attribution retirée : offre par défaut.' : 'Ce compte n\'avait pas d\'attribution.');
        return 0;
      case 'activate':
      case 'suspend':
      case 'pending': {
        const status = command === 'activate' ? 'active' : command === 'suspend' ? 'suspended' : 'pending';
        log(`Statut modifié : ${describe(await adminSetStatus(sql, target, status))}`);
        return 0;
      }
      case 'grant-owner': {
        const by = option(args, '--by');
        if (!by) { log('--by <nom> obligatoire (qui attribue le rôle).'); return 2; }
        log(`Propriétaire désigné : ${describe(await adminGrantOwner(sql, target, by, option(args, '--note')))}`);
        return 0;
      }
      case 'revoke-owner':
        log(await adminRevokeOwner(sql, target) ? 'Rôle de propriétaire retiré.' : 'Ce compte n\'était pas propriétaire.');
        return 0;
      default:
        log(USAGE);
        return 2;
    }
  } catch (error) {
    log(error instanceof AdminError ? `Refusé : ${error.message}` : `Échec : ${describeDbError(error)}`);
    return 1;
  }
}

const invokedDirectly = (() => {
  try { return !!process.argv[1] && /admin(Cli)?\.(js|ts|mjs)$/.test(process.argv[1]); } catch { return false; }
})();
if (invokedDirectly) {
  void (async () => {
    const config = loadSaasConfig(process.env);
    if (config.database.status !== 'configured') { console.error('DATABASE_URL absente ou invalide.'); process.exit(1); }
    const db = createDatabase(config.database.config);
    config.warnings.filter(w => w.startsWith('Facturation')).forEach(w => console.warn(w));
    let billing: AdminBilling | undefined;
    if (config.billing.status === 'configured') {
      const c = config.billing.config;
      const gateway = createStripeGateway({ secretKey: c.secretKey, webhookSecret: c.webhookSecret }, [c.prices.pro]);
      billing = { config: c, gateway, service: createBillingService({ config: c, gateway, store: postgresBillingStore(db.sql) }) };
    }
    const code = await runAdmin(db.sql, process.argv.slice(2), m => console.log(m), billing ? { billing } : {});
    await db.close().catch(() => {});
    process.exit(code);
  })();
}
