/**
 * ScoutVision - adresse du client, interprétation unique de X-Forwarded-For
 *
 * Partagée par le garde d'accès (limite des connexions, server/privateServer.ts) et par la limite de débit
 * des fonctions IA (server/scoutReportPlugin.ts) : une seule règle pour décider quand l'en-tête est fiable.
 */

import type { IncomingMessage } from 'node:http';

/**
 * Adresse du client. Derrière le proxy de l'hébergeur, l'entrée la plus à droite de
 * X-Forwarded-For est celle que le proxy a ajoutée : les entrées de gauche viennent du client et
 * peuvent être inventées. Sans proxy de confiance : l'adresse de la socket.
 */
export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const hops = String(req.headers['x-forwarded-for'] ?? '').split(',').map(h => h.trim()).filter(Boolean);
    if (hops.length) return hops[hops.length - 1].slice(0, 64);
  }
  return req.socket?.remoteAddress ?? 'inconnu';
}
