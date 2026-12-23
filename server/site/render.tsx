/**
 * Tessera - rendu serveur du corps d'une page publique (balisage statique, sans hydratation)
 *
 * Les pages publiques n'ont aucun état React : renderToStaticMarkup suffit, et aucun code de l'application ne part
 * vers le navigateur. Les interactions (thème, mesure d'audience) sont posées par site.ts sur des attributs data-*.
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SitePage } from '../../components/site/pages';
import type { SiteContext } from '../../components/site/context';
import type { SiteRoute } from '../../components/site/routes';
import { frenchTypography } from './typography';

/** Balisage du corps, avec les espaces insécables de la typographie française (server/site/typography.ts) */
export function renderSitePage(route: SiteRoute, ctx: SiteContext): string {
  return frenchTypography(renderToStaticMarkup(<SitePage route={route} ctx={ctx} />));
}
