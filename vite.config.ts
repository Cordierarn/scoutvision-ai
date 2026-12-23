import path from 'path';
import { readFileSync } from 'fs';
import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { RevocationList, loadAuthConfig, readCookie, sessionCookieName, verifySessionToken } from './server/auth';
import { createPrivateServer, isLoopbackHost, requestOrigin, type ServerMode } from './server/privateServer';
import { contactEmailFrom, createSiteService } from './server/site/service';
import { SOCIAL_IMAGE_PATH } from './server/site/seo';
import { isDataRight, pendingFeatures } from './server/entitlements/plans';
import { scoutReportMiddleware } from './server/scoutReportPlugin';

// Images PitchAPI servies en même origine : le CDN n'envoie pas d'en-tête CORS.
// En développement, ce proxy de Vite est placé derrière le garde d'accès ; en preview et en
// production, le garde sert lui-même /cdn, limité aux photos et logos (server/privateServer.ts).
const cdnProxy = {
  target: 'https://cdn.pitchapi.dev',
  changeOrigin: true,
  rewrite: (p: string) => p.replace(/^\/cdn/, ''),
};

/**
 * Garde d'accès sur `vite` et `vite preview` : mêmes règles qu'en production (session, données
 * privées, endpoints Gemini). Sans variables d'authentification : mode local ouvert, signalé.
 */
/**
 * Pages publiques en développement : corps rendu par le module serveur chargé par Vite (rechargé à chaque
 * modification), gabarit site.html transformé par Vite. Inscriptions fermées (`vite` sert le mode legacy seulement),
 * indexation fermée. `vite preview` ne les sert pas (comportement historique) : npm start après le build.
 */
function devSite(server: ViteDevServer, env: Record<string, string>) {
  const rights = (env.TESSERA_DATA_RIGHTS ?? '').split(',').map(r => r.trim().toLowerCase()).filter(isDataRight);
  return createSiteService({
    indexable: false,
    contactEmail: contactEmailFrom(env.TESSERA_CONTACT_EMAIL),
    signUpOpen: false,
    withheld: pendingFeatures(rights),
    publicOrigin: null,
  }, {
    template: () => server.transformIndexHtml('/site.html', readFileSync(path.resolve(__dirname, 'site.html'), 'utf8')),
    render: async (route, ctx) => ((await server.ssrLoadModule('/server/site/render.tsx')) as typeof import('./server/site/render')).renderSitePage(route, ctx),
    requestOrigin: req => requestOrigin(req, { trustProxy: false }),
  });
}

function privateServer(env: Record<string, string>, auth: ReturnType<typeof loadAuthConfig>): Plugin {
  // Déconnexions partagées entre le garde HTTP et la vérification des WebSocket
  const revoked = new RevocationList();
  const make = (mode: ServerMode, site?: ReturnType<typeof createSiteService>) => {
    if (!auth) console.warn('\n  ScoutVision : authentification non configurée, accès local ouvert, limité à cet ordinateur (127.0.0.1). Voir docs/deployment.md.\n');
    if (env.TESSERA_AUTH_MODE && env.TESSERA_AUTH_MODE !== 'legacy') console.warn('  ScoutVision : `vite` sert le mode legacy seulement ; comptes Supabase : npm run build && npm start (docs/authentication.md).\n');
    return createPrivateServer({
      mode,
      auth,
      distDir: path.resolve(__dirname, 'dist'),
      dataDir: path.resolve(__dirname, env.SCOUTVISION_DATA_DIR || 'public/data'),
      secureCookies: false,
      trustProxy: false,
      hsts: false,
      cdn: mode === 'dev' ? 'next' : 'proxy',
      revoked,
      ...(site ? { site } : {}),
      api: scoutReportMiddleware({ apiKey: env.GEMINI_API_KEY || undefined, model: env.GEMINI_MODEL || undefined,
        anthropicApiKey: env.ANTHROPIC_API_KEY || undefined, claudeModel: env.CLAUDE_MODEL || undefined, claudeEffort: env.CLAUDE_EFFORT || undefined,
        textModels: env.GEMINI_TEXT_MODELS || undefined, searchModels: env.GEMINI_SEARCH_MODELS || undefined, dataDir: path.resolve(__dirname, env.SCOUTVISION_DATA_DIR || 'public/data') }),
    });
  };
  return {
    name: 'scoutvision-private-server',
    configureServer(server) {
      server.middlewares.use(make('dev', devSite(server, env)));
      // Canal WebSocket de Vite (rechargement à chaud) : hors des middlewares, donc gardé ici.
      // Sans session valide, la connexion est coupée avant Vite ; le client navigateur n'a
      // jamais besoin de demander des modules par ce canal (invocation coupée).
      const http = server.httpServer;
      if (auth && http) {
        const emit = http.emit.bind(http) as (event: string, ...args: unknown[]) => boolean;
        http.emit = ((event: string, ...args: unknown[]) => {
          if (event === 'upgrade') {
            const req = args[0] as { headers: { cookie?: string; host?: string } };
            const socket = args[1] as { destroy: () => void };
            const valid = isLoopbackHost(req.headers.host) && verifySessionToken(auth, readCookie(req.headers.cookie, sessionCookieName(false)), revoked);
            if (!valid) { socket.destroy(); return true; }
          }
          return emit(event, ...args);
        }) as typeof http.emit;
      }
      (server as unknown as { environments?: { client?: { hot?: { setInvokeHandler?: (h: undefined) => void } } } }).environments?.client?.hot?.setInvokeHandler?.(undefined);
    },
    configurePreviewServer(server) { server.middlewares.use(make('preview')); },
  };
}

/**
 * Développement : aucun fichier des dossiers privés ne peut être chargé comme module, quelle que
 * soit l'URL (/@id/, alias @/, chemin absolu, ?import, ?raw). L'application ne fait que fetch()
 * sur /data, servi par le garde ; elle n'importe jamais ces fichiers.
 */
function denyPrivateModules(dataDir: string): Plugin {
  const roots = [dataDir, path.resolve(__dirname, 'public/data'), path.resolve(__dirname, 'dist'), path.resolve(__dirname, 'dist-server'), path.resolve(__dirname, '.cache'), path.resolve(__dirname, 'exports')];
  const isPrivate = (id: string) => {
    const file = path.resolve(id.split('?')[0].replace(/^\/@fs/, ''));
    return roots.some(r => file === r || file.startsWith(r + path.sep)) || /(^|[\\/])\.env(\.|$)/.test(file);
  };
  return {
    name: 'scoutvision-deny-private-modules',
    enforce: 'pre',
    apply: 'serve',
    load(id) {
      if (isPrivate(id)) this.error('Fichier privé : jamais servi comme module.');
    },
  };
}

/**
 * Seul fichier de public/ publié dans dist/ : le logo. Les données restent hors du build.
 * S'y ajoute l'aperçu de partage des pages publiques (généré par la marque), à son adresse fixe.
 */
const SOCIAL_PREVIEW = path.resolve(__dirname, 'brand/assets/png/social-preview-1200x630.png');
function publishLogo(): Plugin {
  return {
    name: 'scoutvision-publish-logo',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'logo.svg', source: readFileSync(path.resolve(__dirname, 'public/logo.svg')) });
      this.emitFile({ type: 'asset', fileName: SOCIAL_IMAGE_PATH.slice(1), source: readFileSync(SOCIAL_PREVIEW) });
    },
  };
}

/**
 * Navigateurs pris en charge par le build : liste fixée ici, car la valeur par défaut de Vite change d'une version
 * majeure à l'autre (Vite 8 partirait de Chrome 111 et Safari 16.4). C'est celle de Vite 6, inchangée.
 */
const BROWSER_TARGETS = ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'];

/**
 * Script de démarrage du thème (theme/boot.js, généré depuis les jetons) : script classique et bloquant, pour poser
 * le thème avant le premier rendu sans script en ligne (interdit par la politique de sécurité). Vite ne regroupe que
 * les modules et laisse cette balise telle quelle ; le fichier est donc déclaré dans chaque page par un lien
 * `preload`, que Vite émet avec un nom haché et inscrit au manifeste de la page (il fait ainsi partie des fichiers
 * publics de la page de connexion, comme son CSS et ses polices). Ici, la balise script reçoit la même adresse.
 * En développement, les deux balises pointent déjà vers le fichier source.
 */
const THEME_BOOT = /theme[\\/]boot\.js$/;
function themeBoot(): Plugin {
  const SCRIPT = 'src="/theme/boot.js"';
  return {
    name: 'tessera-theme-boot',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const href = /<link rel="preload" as="script" href="([^"]+)"/.exec(html)?.[1];
        if (!href || href.startsWith('data:') || href === '/theme/boot.js') throw new Error(`${ctx.filename} : theme/boot.js n'a pas été émis comme fichier du build.`);
        if (!html.includes(SCRIPT)) throw new Error(`${ctx.filename} : balise <script ${SCRIPT}> absente.`);
        return html.replace(SCRIPT, `src="${href}"`);
      },
    },
  };
}

export default defineConfig(({ mode, isSsrBuild }) => {
    // Variables lues par le serveur seulement : aucune n'est injectée dans le bundle.
    // Seules les variables préfixées VITE_ atteignent import.meta.env côté client.
    const env = loadEnv(mode, '.', '');
    const exposed = Object.keys(env).filter(k => k.startsWith('VITE_') && /GEMINI|API_KEY|SECRET|TOKEN|PASSWORD|HASH|SESSION|AUTH|DATABASE|POSTGRES|SUPABASE|SENTRY|DSN|STRIPE|BILLING|WEBHOOK/i.test(k));
    if (exposed.length > 0) {
      throw new Error(`Variables secrètes exposées au navigateur par le préfixe VITE_ : ${exposed.join(', ')}. Renommez-les sans VITE_.`);
    }
    const auth = isSsrBuild ? null : loadAuthConfig(env);    // variables partielles ou invalides : Vite refuse de démarrer
    // `vite dev` et `vite preview` n'écoutent que sur cet ordinateur, avec ou sans authentification :
    // le serveur de développement expose par nature des sources et un canal de modules ; l'accès
    // depuis un autre appareil passe par le serveur de production (npm run build && npm start)
    const host = '127.0.0.1';
    const dataDir = path.resolve(__dirname, env.SCOUTVISION_DATA_DIR || 'public/data');
    return {
      server: {
        port: 3000,
        host,
        proxy: { '/cdn': cdnProxy },
      },
      preview: { host },
      plugins: [react(), ...(isSsrBuild ? [] : [denyPrivateModules(dataDir), privateServer(env, auth), publishLogo(), themeBoot()])],
      publicDir: 'public',
      // Serveur : le serveur de production, le lanceur de migrations (phase de release), l'outil d'administration des comptes
      // et le contrôle de préparation au lancement (lecture seule)
      build: isSsrBuild ? {
        sourcemap: false,
        copyPublicDir: false,
        rollupOptions: { input: { production: path.resolve(__dirname, 'server/production.ts'), migrate: path.resolve(__dirname, 'server/db/migrateCli.ts'), admin: path.resolve(__dirname, 'server/account/adminCli.ts'), launch: path.resolve(__dirname, 'server/launch/main.ts') } },
      } : {
        target: BROWSER_TARGETS,
        // public/ contient les données privées (public/data) : rien n'en est copié dans dist/
        copyPublicDir: false,
        // Manifeste : le serveur y lit les fichiers publics de la page de connexion
        manifest: true,
        sourcemap: false,
        // Le script de démarrage du thème reste un fichier (jamais une adresse data:, que la politique de sécurité refuse)
        assetsInlineLimit: (file: string) => (THEME_BOOT.test(file) ? false : undefined),
        rollupOptions: {
          input: {
            main: path.resolve(__dirname, 'index.html'),
            login: path.resolve(__dirname, 'login.html'),
            // Pages publiques : gabarit rempli par le serveur (server/site), script sans code de l'application
            site: path.resolve(__dirname, 'site.html'),
          },
        },
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
