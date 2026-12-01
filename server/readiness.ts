/**
 * Tessera - vivacité et disponibilité
 *
 * - /healthz (vivacité) : le processus répond. Toujours `ok`, sans dépendance.
 * - /readyz (disponibilité) : le service peut-il servir sa charge attendue ? Données football installées,
 *   et base SaaS joignable seulement si elle est exigée (TESSERA_DATABASE_REQUIRED=1, phases à venir).
 *   En Phase 2 la base est informative : son absence ou sa panne n'empêche pas l'application football de servir.
 *
 * La base n'est jamais interrogée à chaque requête : une sonde (`select 1`) tourne en arrière-plan et
 * /readyz lit son dernier état. Réponse sans détail sensible : des états, jamais d'hôte, d'URL ni de trace.
 */

export type DatabaseStatus = 'disabled' | 'misconfigured' | 'unknown' | 'ok' | 'unavailable';

export interface ReadinessReport {
  status: 'ready' | 'not_ready';
  checks: { data: 'ready' | 'loading'; database: DatabaseStatus };
}

export interface ReadinessSources {
  dataReady: () => boolean;
  database: () => DatabaseStatus;
  databaseRequired: boolean;
}

export function readinessReport(sources: ReadinessSources): ReadinessReport {
  const data = sources.dataReady() ? 'ready' : 'loading';
  const database = sources.database();
  const ready = data === 'ready' && (!sources.databaseRequired || database === 'ok');
  return { status: ready ? 'ready' : 'not_ready', checks: { data, database } };
}

export interface DatabaseProbeOptions {
  intervalMs?: number;
  timeoutMs?: number;
  /** Changement d'état (journal) : appelé une fois par transition, jamais à chaque sonde */
  onChange?: (status: DatabaseStatus, detail?: string) => void;
}

/** Sonde périodique de la base ; l'état initial est « unknown » jusqu'au premier résultat */
export class DatabaseProbe {
  private current: DatabaseStatus = 'unknown';
  private timer: ReturnType<typeof setInterval> | undefined;
  private running: Promise<DatabaseStatus> | null = null;

  constructor(private ping: (timeoutMs: number) => Promise<void>, private options: DatabaseProbeOptions = {}) {}

  status(): DatabaseStatus { return this.current; }

  /** Une sonde (jamais deux en même temps) ; ne lève jamais */
  check(): Promise<DatabaseStatus> {
    if (this.running) return this.running;
    this.running = (async () => {
      let next: DatabaseStatus;
      let detail: string | undefined;
      try {
        await this.ping(this.options.timeoutMs ?? 3000);
        next = 'ok';
      } catch (error) {
        next = 'unavailable';
        detail = error instanceof Error ? error.message : undefined;
      }
      if (next !== this.current) {
        this.current = next;
        try { this.options.onChange?.(next, detail); } catch { /* journal en échec : sans effet sur la sonde */ }
      }
      return next;
    })().finally(() => { this.running = null; });
    return this.running;
  }

  start(): void {
    if (this.timer) return;
    void this.check();
    this.timer = setInterval(() => { void this.check(); }, this.options.intervalMs ?? 30_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
