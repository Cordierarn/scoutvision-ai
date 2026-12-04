/**
 * Tessera - suivi des erreurs (Sentry, région UE), serveur uniquement
 *
 * Facultatif : sans SENTRY_DSN, chaque appel est sans effet. Construit sur @sentry/core seul (aucune
 * instrumentation automatique, aucune dépendance) : un client minimal, un transport fetch, une portée
 * propre à Tessera (pas d'état global).
 *
 * Données envoyées : type, message (masqué : e-mail, jeton, clé) et pile de l'erreur, environnement, version,
 * quelques étiquettes. Région UE obligatoire (*.de.sentry.io) : un projet d'une autre région n'est pas utilisé.
 * Jamais : requête HTTP (en-têtes, cookies, corps), utilisateur, nom du serveur, fil d'événements, données
 * football ou client. Le navigateur ne reçoit jamais le DSN : ses erreurs passent par /api/client-errors.
 * Une panne du suivi (réseau, quota, DSN refusé) ne peut jamais interrompre Tessera : tout est intercepté.
 */

import {
  Client, Scope, createStackParser, createTransport, dedupeIntegration, eventFromMessage, eventFromUnknownInput, linkedErrorsIntegration,
} from '@sentry/core';
import type { ClientOptions, Event, EventHint, ParameterizedString, SeverityLevel, StackFrame, StackLineParser, Transport, TransportMakeRequestResponse, TransportRequest } from '@sentry/core';
import type { MonitoringConfig } from './config';
import { redact } from './log';

export interface ClientErrorReport {
  kind: 'error' | 'unhandledrejection';
  message: string;
  stack?: string;
  path?: string;
}

export interface Monitor {
  readonly enabled: boolean;
  captureException(error: unknown, tags?: Record<string, string>): void;
  captureClientError(report: ClientErrorReport): void;
  /** Envoie les événements en attente (arrêt du processus) ; ne lève jamais */
  flush(timeoutMs?: number): Promise<void>;
}

export const disabledMonitor: Monitor = {
  enabled: false,
  captureException() {},
  captureClientError() {},
  async flush() {},
};

// ============================================
// PILE D'APPELS (V8 : Node et Chromium ; Gecko : Firefox)
// ============================================

/** Adresse sans origine (https://hôte/assets/x.js → /assets/x.js) : ni domaine de production ni paramètres */
const cleanFile = (file: string) => file.replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*$/, '');

const frame = (fn: string | undefined, file: string, line: string, col: string): StackFrame => {
  const filename = cleanFile(file);
  return { filename, function: fn || '?', lineno: Number(line), colno: Number(col), in_app: !filename.includes('node_modules') && !filename.startsWith('node:') };
};

const V8_LINE = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/;
const GECKO_LINE = /^\s*(.*?)@(.+?):(\d+):(\d+)\s*$/;
const v8Parser: StackLineParser = [90, line => { const m = V8_LINE.exec(line); return m ? frame(m[1], m[2], m[3], m[4]) : undefined; }];
const geckoParser: StackLineParser = [80, line => { const m = GECKO_LINE.exec(line); return m ? frame(m[1], m[2], m[3], m[4]) : undefined; }];
export const stackParser = createStackParser(v8Parser, geckoParser);

// ============================================
// CLIENT SENTRY MINIMAL
// ============================================

class TesseraSentryClient extends Client<ClientOptions> {
  public constructor(options: ClientOptions) { super(options); }
  eventFromException(exception: unknown, hint?: EventHint): PromiseLike<Event> {
    return Promise.resolve(eventFromUnknownInput(this, this.getOptions().stackParser, exception, hint));
  }
  eventFromMessage(message: ParameterizedString, level: SeverityLevel = 'info', hint?: EventHint): PromiseLike<Event> {
    return Promise.resolve(eventFromMessage(this.getOptions().stackParser, message, level, hint, false));
  }
}

/** Événement débarrassé de toute donnée de contexte non voulue */
export function scrubEvent<E extends Event>(event: E): E {
  delete event.request;
  delete event.user;
  delete event.server_name;
  delete event.breadcrumbs;
  delete event.extra;
  if (event.contexts) {
    // Seul le contexte d'exécution (version de Node) est gardé
    event.contexts = event.contexts.runtime ? { runtime: event.contexts.runtime } : {};
  }
  // Textes libres (message d'erreur, message du navigateur) : mêmes masques que le journal (e-mail, jeton, clé…)
  if (typeof event.message === 'string') event.message = redact(event.message, 1000);
  for (const value of event.exception?.values ?? []) {
    if (typeof value.value === 'string') value.value = redact(value.value, 1000);
  }
  return event;
}

export type MakeRequest = (url: string, request: TransportRequest) => Promise<TransportMakeRequestResponse>;

const fetchRequest: MakeRequest = async (url, request) => {
  const res = await fetch(url, { method: 'POST', body: request.body as BodyInit, signal: AbortSignal.timeout(5000) });
  return { statusCode: res.status, headers: { 'x-sentry-rate-limits': res.headers.get('X-Sentry-Rate-Limits'), 'retry-after': res.headers.get('Retry-After') } };
};

export interface CreateMonitorOptions {
  log?: (message: string) => void;
  /** Envoi HTTP (tests : sans réseau) */
  makeRequest?: MakeRequest;
}

export function createMonitor(config: MonitoringConfig | null, options: CreateMonitorOptions = {}): Monitor {
  if (!config) return disabledMonitor;
  const log = options.log ?? (m => console.warn(m));
  const makeRequest = options.makeRequest ?? fetchRequest;
  let warned = false;
  const warnOnce = () => {
    if (warned) return;
    warned = true;
    try { log('Suivi des erreurs : envoi impossible (réseau, quota ou DSN refusé) ; Tessera continue sans.'); } catch { /* rien */ }
  };

  let scope: Scope;
  let client: TesseraSentryClient;
  try {
    const transport = (transportOptions: Parameters<typeof createTransport>[0] & { url: string }): Transport =>
      createTransport(transportOptions, async request => {
        try {
          const res = await makeRequest(transportOptions.url, request);
          if (res.statusCode && res.statusCode >= 400) warnOnce();
          return res;
        } catch (error) {
          warnOnce();
          throw error;
        }
      });
    client = new TesseraSentryClient({
      dsn: config.dsn,
      environment: config.environment,
      ...(config.release ? { release: config.release } : {}),
      dataCollection: { userInfo: false },
      sendClientReports: false,
      maxBreadcrumbs: 0,
      attachStacktrace: false,
      stackParser,
      integrations: [dedupeIntegration(), linkedErrorsIntegration()],
      transport: transport as ClientOptions['transport'],
      beforeSend: event => scrubEvent(event),
      _metadata: { sdk: { name: 'tessera.server', version: '1.0.0' } },
    });
    scope = new Scope();
    scope.setClient(client);
    client.init();
  } catch {
    log('Suivi des erreurs : initialisation impossible, désactivé.');
    return disabledMonitor;
  }

  const capture = (error: unknown, tags: Record<string, string>) => {
    try {
      const s = scope.clone();
      s.setTags(tags);
      s.captureException(error);
    } catch { /* jamais d'échec visible */ }
  };

  return {
    enabled: true,
    captureException(error, tags = {}) { capture(error, { source: 'server', ...tags }); },
    captureClientError(report) {
      const error = new Error(report.message.slice(0, 500));
      error.name = 'ErreurNavigateur';
      error.stack = `ErreurNavigateur: ${error.message}\n${(report.stack ?? '').slice(0, 4000)}`;
      capture(error, { source: 'browser', kind: report.kind, ...(report.path ? { path: report.path.slice(0, 200) } : {}) });
    },
    async flush(timeoutMs = 2000) {
      try { await client.flush(timeoutMs); } catch { /* rien */ }
    },
  };
}
