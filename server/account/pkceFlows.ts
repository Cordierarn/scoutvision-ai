/**
 * Tessera - flux PKCE des liens envoyés par e-mail (serveur uniquement)
 *
 * Les modèles d'e-mail par défaut de Supabase pointent vers son point /verify ; en flux PKCE, Supabase confirme le
 * lien puis redirige vers l'URL de retour avec un code d'autorisation en paramètre (`?code=`, jamais de jeton dans
 * l'URL). Ce code ne s'échange contre une session qu'avec le vérificateur PKCE créé au moment de l'envoi.
 *
 * Le vérificateur ne quitte jamais le serveur :
 * - à l'envoi, un identifiant de flux aléatoire (256 bits) est ajouté à l'URL de retour (`/auth/confirm?f=…`) ;
 * - les entrées du SDK qui portent le vérificateur sont chiffrées (AES-256-GCM) avec une clé dérivée de cet
 *   identifiant, et rangées en base sous une empreinte distincte de ce même identifiant : la base seule ne permet ni
 *   de retrouver un lien ni de lire un vérificateur ;
 * - au retour, la ligne est supprimée en la lisant (usage unique), puis le code est échangé par le SDK officiel.
 * Un identifiant inconnu, déjà utilisé ou expiré ne mène à aucun appel au service d'authentification.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Sql } from '../db/client';

export type FlowKind = 'signup' | 'recovery';

/** Entrées du stockage du SDK propres au flux (clés « …-code-verifier ») */
export type VerifierEntries = Record<string, string>;

export interface PkceMaterial {
  /** Identifiant de flux du SDK (créneau de son vérificateur) */
  sdkFlowId: string | null;
  entries: VerifierEntries;
}

export interface TakenFlow { kind: FlowKind; material: PkceMaterial; expired: boolean }

export interface PkceFlowStore {
  save(flowId: string, kind: FlowKind, material: PkceMaterial, ttlMs: number): Promise<void>;
  /** Lecture et suppression en une fois (usage unique) ; null si l'identifiant est inconnu ou déjà utilisé */
  take(flowId: string): Promise<TakenFlow | null>;
}

export const FLOW_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** Durée de conservation : au-delà, le lien ne peut plus ouvrir de session (Supabase refuse l'échange après 5 minutes) */
export const FLOW_TTL_MS: Record<FlowKind, number> = { signup: 24 * 3600_000, recovery: 3600_000 };

export const newFlowId = () => randomBytes(32).toString('base64url');

const derive = (label: string, flowId: string) => createHash('sha256').update(`tessera-pkce-${label}:${flowId}`).digest();
export const flowIdHash = (flowId: string) => derive('id', flowId).toString('base64url');

export function sealMaterial(flowId: string, material: PkceMaterial): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', derive('cle', flowId), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(material), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function openMaterial(flowId: string, sealed: string): PkceMaterial | null {
  try {
    const raw = Buffer.from(sealed, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', derive('cle', flowId), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const parsed = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || typeof parsed.entries !== 'object') return null;
    return { sdkFlowId: typeof parsed.sdkFlowId === 'string' ? parsed.sdkFlowId : null, entries: parsed.entries };
  } catch {
    return null;
  }
}

/** Table des flux : insertion, lecture-suppression atomique, purge */
export interface FlowTable {
  insert(row: { idHash: string; kind: FlowKind; payload: string; expiresAt: Date }): Promise<void>;
  takeByHash(idHash: string): Promise<{ kind: FlowKind; payload: string; expiresAt: Date } | null>;
  purgeOlderThan(date: Date): Promise<void>;
}

export function createPkceFlowStore(table: FlowTable, now: () => number = Date.now): PkceFlowStore {
  return {
    async save(flowId, kind, material, ttlMs) {
      if (!FLOW_ID_PATTERN.test(flowId)) throw new Error('identifiant de flux invalide');
      // Purge des flux expirés depuis plus d'un jour (gardés un temps pour distinguer « expiré » de « inconnu »)
      await table.purgeOlderThan(new Date(now() - 24 * 3600_000));
      await table.insert({ idHash: flowIdHash(flowId), kind, payload: sealMaterial(flowId, material), expiresAt: new Date(now() + ttlMs) });
    },
    async take(flowId) {
      if (!FLOW_ID_PATTERN.test(flowId)) return null;
      const row = await table.takeByHash(flowIdHash(flowId));
      if (!row) return null;
      const material = openMaterial(flowId, row.payload);
      if (!material) return null;
      return { kind: row.kind, material, expired: row.expiresAt.getTime() <= now() };
    },
  };
}

export function postgresFlowTable(sql: Sql): FlowTable {
  return {
    async insert(row) {
      await sql`insert into tessera.auth_flows (id_hash, kind, payload, expires_at) values (${row.idHash}, ${row.kind}, ${row.payload}, ${row.expiresAt})`;
    },
    async takeByHash(idHash) {
      const rows = await sql<{ kind: FlowKind; payload: string; expires_at: Date }[]>`
        delete from tessera.auth_flows where id_hash = ${idHash} returning kind, payload, expires_at`;
      return rows[0] ? { kind: rows[0].kind, payload: rows[0].payload, expiresAt: rows[0].expires_at } : null;
    },
    async purgeOlderThan(date) {
      await sql`delete from tessera.auth_flows where expires_at < ${date}`;
    },
  };
}

/** Table en mémoire (tests) */
export function memoryFlowTable(): FlowTable & { rows: Map<string, { kind: FlowKind; payload: string; expiresAt: Date }> } {
  const rows = new Map<string, { kind: FlowKind; payload: string; expiresAt: Date }>();
  return {
    rows,
    async insert(row) { rows.set(row.idHash, { kind: row.kind, payload: row.payload, expiresAt: row.expiresAt }); },
    async takeByHash(idHash) { const r = rows.get(idHash) ?? null; rows.delete(idHash); return r; },
    async purgeOlderThan(date) { rows.forEach((r, k) => { if (r.expiresAt < date) rows.delete(k); }); },
  };
}
