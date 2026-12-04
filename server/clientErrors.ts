/**
 * Tessera - POST /api/client-errors : erreurs fatales du navigateur
 *
 * Monté derrière le garde d'accès (session valide et origine vérifiée, comme tout /api). Le navigateur
 * n'envoie que le type, le message, la pile et le chemin de la page (sans paramètres ni fragment) ; le
 * serveur borne chaque champ, limite le débit par client, écrit une ligne de journal et transmet au suivi
 * des erreurs s'il est configuré. Réponse 204, jamais d'écho du contenu.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { clientIp } from './clientIp';
import type { ClientErrorReport, Monitor } from './monitoring';
import { createRateLimiter } from './scoutReport';
import { readBody } from './scoutReportPlugin';
import { REQUEST_ID_HEADER, formatLog } from './log';

export const CLIENT_ERRORS_PATH = '/api/client-errors';
const MAX_BODY = 8 * 1024;
const KINDS = ['error', 'unhandledrejection'] as const;

type Next = (err?: unknown) => void;

export function parseClientError(body: unknown): ClientErrorReport | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { kind, message, stack, path } = body as Record<string, unknown>;
  if (!KINDS.includes(kind as ClientErrorReport['kind'])) return null;
  if (typeof message !== 'string' || !message.trim() || message.length > 500) return null;
  if (stack !== undefined && (typeof stack !== 'string' || stack.length > 4000)) return null;
  if (path !== undefined && (typeof path !== 'string' || path.length > 200 || !path.startsWith('/'))) return null;
  return {
    kind: kind as ClientErrorReport['kind'],
    message: message.trim(),
    ...(typeof stack === 'string' && stack ? { stack } : {}),
    // Chemin seul : ni paramètres ni fragment (filtres partagés)
    ...(typeof path === 'string' && path ? { path: path.split(/[?#]/)[0] } : {}),
  };
}

export interface ClientErrorsOptions {
  monitor: Monitor;
  trustProxy?: boolean;
  log?: (message: string) => void;
  rateLimit?: { limit: number; windowMs: number };
}

export function clientErrorsMiddleware(options: ClientErrorsOptions) {
  const log = options.log ?? (m => console.warn(m));
  const allow = createRateLimiter(options.rateLimit?.limit ?? 20, options.rateLimit?.windowMs ?? 10 * 60 * 1000);
  const send = (res: ServerResponse, status: number, body?: unknown) => {
    res.statusCode = status;
    res.setHeader('Cache-Control', 'no-store');
    if (body === undefined) return res.end();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  };

  return async (req: IncomingMessage, res: ServerResponse, next: Next) => {
    if ((req.url ?? '').split('?')[0] !== CLIENT_ERRORS_PATH) return next();
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Méthode non autorisée.' }); }
    if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) return send(res, 415, { error: 'Content-Type application/json attendu.' });
    if (!allow(clientIp(req, !!options.trustProxy))) return send(res, 429, { error: 'Trop de rapports.' });
    let report: ClientErrorReport | null;
    try {
      report = parseClientError(JSON.parse(await readBody(req, MAX_BODY)));
    } catch (error) {
      return (error as { status?: number }).status === 413 ? send(res, 413, { error: 'Rapport trop volumineux.' }) : send(res, 400, { error: 'Rapport invalide.' });
    }
    if (!report) return send(res, 400, { error: 'Rapport invalide.' });
    // Ligne structurée et masquée : le message vient du navigateur (ni retour à la ligne, ni e-mail, ni jeton)
    try {
      log(formatLog('warn', 'client.error', {
        request_id: String(res.getHeader(REQUEST_ID_HEADER) ?? '') || undefined,
        kind: report.kind,
        path: report.path ?? '?',
        message: report.message.slice(0, 200),
      }));
    } catch { /* rien */ }
    options.monitor.captureClientError(report);
    return send(res, 204);
  };
}
