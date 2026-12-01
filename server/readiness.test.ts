import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseProbe, readinessReport } from './readiness';
import { createPrivateServer } from './privateServer';
import type { ReadinessReport } from './readiness';

describe('readinessReport', () => {
  it('Phase 2 : base facultative, seule la présence des données décide', () => {
    expect(readinessReport({ dataReady: () => true, database: () => 'disabled', databaseRequired: false }))
      .toEqual({ status: 'ready', checks: { data: 'ready', database: 'disabled' } });
    expect(readinessReport({ dataReady: () => true, database: () => 'unavailable', databaseRequired: false }).status).toBe('ready');
    expect(readinessReport({ dataReady: () => false, database: () => 'ok', databaseRequired: false }))
      .toEqual({ status: 'not_ready', checks: { data: 'loading', database: 'ok' } });
  });

  it('base exigée (phases à venir) : indisponible, inconnue ou mal configurée = pas prêt', () => {
    for (const database of ['unavailable', 'unknown', 'misconfigured', 'disabled'] as const) {
      expect(readinessReport({ dataReady: () => true, database: () => database, databaseRequired: true }).status).toBe('not_ready');
    }
    expect(readinessReport({ dataReady: () => true, database: () => 'ok', databaseRequired: true }).status).toBe('ready');
  });
});

describe('DatabaseProbe', () => {
  it('état inconnu, puis ok ; un seul journal par changement d\'état', async () => {
    let healthy = true;
    const changes: string[] = [];
    const probe = new DatabaseProbe(async () => { if (!healthy) throw new Error('base injoignable (ECONNREFUSED)'); }, { onChange: (s, d) => changes.push(d ? `${s}:${d}` : s) });
    expect(probe.status()).toBe('unknown');
    await probe.check();
    await probe.check();
    expect(probe.status()).toBe('ok');
    healthy = false;
    await probe.check();
    await probe.check();
    expect(probe.status()).toBe('unavailable');
    healthy = true;
    await probe.check();
    expect(changes).toEqual(['ok', 'unavailable:base injoignable (ECONNREFUSED)', 'ok']);
  });

  it('jamais deux sondes simultanées ; un journal en échec n\'arrête pas la sonde', async () => {
    const ping = vi.fn(() => new Promise<void>(resolve => setTimeout(resolve, 20)));
    const probe = new DatabaseProbe(ping, { onChange: () => { throw new Error('journal cassé'); } });
    await Promise.all([probe.check(), probe.check(), probe.check()]);
    expect(ping).toHaveBeenCalledTimes(1);
    expect(probe.status()).toBe('ok');
  });

  it('start / stop : sonde périodique arrêtée proprement', async () => {
    vi.useFakeTimers();
    try {
      const ping = vi.fn(async () => {});
      const probe = new DatabaseProbe(ping, { intervalMs: 1000 });
      probe.start();
      await vi.advanceTimersByTimeAsync(3100);
      probe.stop();
      const calls = ping.mock.calls.length;
      await vi.advanceTimersByTimeAsync(5000);
      expect(calls).toBe(4);
      expect(ping.mock.calls.length).toBe(calls);
    } finally { vi.useRealTimers(); }
  });
});

describe('/healthz et /readyz (garde d\'accès, serveur HTTP réel)', () => {
  let server: Server | undefined;
  let dir: string | undefined;
  afterEach(() => new Promise<void>(resolve => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
    server ? server.close(() => resolve()) : resolve();
  }));

  async function start(readiness?: () => ReadinessReport, dataReady = true) {
    dir = mkdtempSync(path.join(tmpdir(), 'tessera-dist-'));
    const handler = createPrivateServer({
      mode: 'production', auth: null, distDir: dir, dataDir: dir, secureCookies: false, trustProxy: false, hsts: false, cdn: 'proxy',
      dataReady: () => dataReady, log: () => {}, ...(readiness ? { readiness } : {}),
    });
    server = createServer((req, res) => { void handler(req, res); });
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }

  it('vivacité : toujours ok, même données absentes', async () => {
    const base = await start(undefined, false);
    const res = await fetch(`${base}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
  });

  it('disponibilité par défaut : 503 tant que les données manquent, 200 ensuite ; aucun détail sensible', async () => {
    let base = await start(undefined, false);
    let res = await fetch(`${base}/readyz`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'not_ready', checks: { data: 'loading', database: 'disabled' } });
    await new Promise<void>(resolve => server!.close(() => resolve()));
    base = await start(undefined, true);
    res = await fetch(`${base}/readyz`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const text = await res.text();
    expect(text).not.toMatch(/postgres|:\/\/|password|stack/i);
  });

  it('base indisponible en Phase 2 : toujours prêt (l\'application football n\'en dépend pas)', async () => {
    const base = await start(() => readinessReport({ dataReady: () => true, database: () => 'unavailable', databaseRequired: false }));
    const res = await fetch(`${base}/readyz`);
    expect(res.status).toBe(200);
    expect((await res.json()).checks.database).toBe('unavailable');
  });

  it('public (sans session) mais en lecture seule', async () => {
    const base = await start();
    expect((await fetch(`${base}/readyz`, { method: 'POST' })).status).toBe(405);
  });
});
