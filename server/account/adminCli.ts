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
 *
 * Sur Heroku : `heroku run node dist-server/admin.js …`. Tout ce qui donne des droits se désigne par l'uuid du
 * compte Supabase Auth (lu avec `show`), jamais par un e-mail ou un nom. Un seul propriétaire au plus.
 * Aucune valeur sensible n'est affichée.
 */

import { loadSaasConfig } from '../config';
import { createDatabase, describeDbError, type Sql } from '../db/client';
import { AdminError, type AdminUser, adminFindUser, adminGrantOwner, adminRevokeOwner, adminSetStatus } from './store';
import { type AdminPlan, adminClearPlan, adminPlanOf, adminSetPlan } from '../entitlements/admin';

const USAGE = 'Usage : admin.js show <e-mail|uuid> | activate <uuid> | suspend <uuid> | pending <uuid> | grant-owner <uuid> --by <nom> [--note <texte>] | revoke-owner <uuid> | plan <uuid> <free|pro> --by <nom> [--until <AAAA-MM-JJ>] [--note <texte>] | plan-clear <uuid>';

const describePlan = (p: AdminPlan) => `offre ${p.label}${p.assigned
  ? ` (attribuée : ${p.assigned.plan}, source ${p.assigned.source}, ${p.assigned.validUntil ? `jusqu'au ${p.assigned.validUntil.slice(0, 10)}` : 'sans échéance'}, par ${p.assigned.assignedBy})`
  : p.effective === 'owner' ? ' (hors offres)' : ' (par défaut, aucune attribution)'}  analyses IA : ${p.usage.day} aujourd'hui, ${p.usage.month} ce mois-ci`;

const describe = (u: AdminUser) => `${u.id}  ${u.email}  adresse ${u.emailConfirmed ? 'confirmée' : 'NON confirmée'}  statut ${u.status ?? 'sans profil'}${u.owner ? '  PROPRIÉTAIRE' : ''}  créé ${u.createdAt.slice(0, 10)}`;

function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

/** Exécute une commande ; renvoie le code de sortie */
export async function runAdmin(sql: Sql, args: string[], log: (m: string) => void): Promise<number> {
  const [command, target] = args;
  if (!command || !target) { log(USAGE); return 2; }
  try {
    switch (command) {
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
    const code = await runAdmin(db.sql, process.argv.slice(2), m => console.log(m));
    await db.close().catch(() => {});
    process.exit(code);
  })();
}
