/// <reference types="vite/client" />
/**
 * Tessera - signalement des erreurs fatales du navigateur (build de production seulement)
 *
 * Exceptions non interceptées et rejets de promesse non traités (y compris les erreurs de rendu de React 19,
 * relayées par window.reportError) : envoyés à POST /api/client-errors, même origine, derrière la session.
 * Aucun service tiers n'est contacté depuis le navigateur et aucun DSN n'y est présent.
 * Envoyés : type, message, pile, chemin de la page (sans paramètres ni fragment, où vivent les filtres
 * partagés). Au plus 5 rapports par page, un seul par message. Les échecs de chargement d'images ne sont pas
 * concernés (ils ne remontent pas jusqu'à window).
 */

export const CLIENT_ERRORS_ENDPOINT = '/api/client-errors';
const MAX_PER_PAGE = 5;

export interface ClientErrorPayload {
  kind: 'error' | 'unhandledrejection';
  message: string;
  stack?: string;
  path: string;
}

/** Rapport à envoyer, ou null (erreur opaque d'un script tiers, contenu vide) */
export function errorPayload(kind: ClientErrorPayload['kind'], reason: unknown, pathname: string, fallbackMessage?: string): ClientErrorPayload | null {
  let message: string;
  let stack: string | undefined;
  if (reason instanceof Error) {
    message = `${reason.name}: ${reason.message}`;
    stack = reason.stack;
  } else if (typeof reason === 'string') message = reason;
  else message = fallbackMessage ?? '';
  message = message.trim();
  if (!message || message === 'Script error.' || message === 'Script error') return null;
  return {
    kind,
    message: message.slice(0, 500),
    ...(stack ? { stack: stack.slice(0, 4000) } : {}),
    path: (pathname || '/').split(/[?#]/)[0].slice(0, 200) || '/',
  };
}

/** Envoi borné : un rapport par message, cinq par page au plus */
export class ErrorReporter {
  private seen = new Set<string>();
  constructor(private send: (payload: ClientErrorPayload) => void, private max = MAX_PER_PAGE) {}
  report(payload: ClientErrorPayload | null): boolean {
    if (!payload || this.seen.size >= this.max) return false;
    const key = `${payload.kind}:${payload.message}`;
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    try { this.send(payload); } catch { /* le signalement ne doit jamais provoquer d'erreur */ }
    return true;
  }
}

/**
 * À appeler avant installSessionGuard : l'envoi utilise le fetch d'origine (un 401 sur un rapport ne
 * provoque pas de redirection).
 */
export function installErrorReporting(win: Window = window, enabled: boolean = import.meta.env.PROD): ErrorReporter | null {
  if (!enabled) return null;
  const fetchImpl = win.fetch.bind(win);
  const reporter = new ErrorReporter(payload => {
    void fetchImpl(CLIENT_ERRORS_ENDPOINT, {
      method: 'POST', credentials: 'same-origin', keepalive: true,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }).catch(() => {});
  });
  win.addEventListener('error', event => {
    reporter.report(errorPayload('error', (event as ErrorEvent).error, win.location.pathname, (event as ErrorEvent).message));
  });
  win.addEventListener('unhandledrejection', event => {
    reporter.report(errorPayload('unhandledrejection', (event as PromiseRejectionEvent).reason, win.location.pathname));
  });
  return reporter;
}
