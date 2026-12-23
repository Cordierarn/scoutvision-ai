# ScoutVision — consignes pour Claude

Plateforme de scouting et de recrutement football fondée sur les données : React 19 + Vite + Tailwind
(racine et `components/`), serveur Node privé (`server/`), pipeline Python (`scripts/`), données privées
PitchAPI. Vue d'ensemble : [README](README.md). État des chantiers et décisions : [roadmap](docs/roadmap.md).

## Règles non négociables

- **Dépôt public.** Aucune donnée privée dans le dépôt, les commits, les PR, les issues, les tests ou les
  captures : noms réels de joueurs ou de clubs, valeurs, cotes, résultats de bankroll, URL de production.
  Tests et exemples : noms fictifs.
- **Données.** `public/data/` est ignoré par Git ; on le remplit avec `npm run data:pull`. Une
  vérification se fait sur les vraies données, jamais sur des données inventées.
- **Secrets.** Côté serveur uniquement (`.env.local`, Config Vars, secrets de workflow), jamais préfixés
  `VITE_`, jamais écrits dans un journal.
- **Le navigateur ne calcule pas les modèles.** Percentiles, indices de rôle, probabilités et projections
  viennent du pipeline ou des artefacts ; une valeur absente vaut `null` et s'affiche « – » ou « N/D ».
- **L'IA rédige, elle ne calcule pas.** Elle reçoit des faits structurés, sa sortie est contrôlée par le
  serveur. Tout changement de prompt incrémente sa version (`PROMPT_VERSION`, `AI_PROMPT_VERSIONS`,
  `BETTING_PROMPT_VERSIONS`) et ajoute un cas de test.
- **Le serveur décide des droits.** L'offre d'un compte se lit en base, jamais dans une requête ; ce qu'une offre
  ne permet pas n'est pas remis par le serveur (fichier, ligne, champ, appel IA). Masquer un bouton ne protège
  rien. Toute règle modifiée incrémente `ENTITLEMENTS_VERSION`. Les fonctions du propriétaire ne figurent dans
  aucune offre. Une fonction qui dépend d'une source tierce (`rights` du catalogue) reste retenue pour tout
  compte client tant que `TESSERA_DATA_RIGHTS` ne déclare pas le droit confirmé : pouvoir remettre une donnée
  n'est pas pouvoir la revendre. Chaque champ, fichier, ressource et modèle remis a sa fiche dans le registre des
  droits (`docs/launch/data-rights.json`, test `server/launch/dataRights.test.ts`) : une nouvelle colonne n'est
  remise qu'une fois classée. Facturation : Stripe en mode essai seulement, désactivée par défaut ; un abonnement
  n'ouvre une offre que d'après l'état relu chez Stripe (jamais le contenu d'un événement, jamais la requête du
  navigateur) ; toute règle de statut modifiée incrémente `BILLING_POLICY_VERSION`.
- **Une valeur manquante reste manquante.** Jamais remplacée par zéro, une moyenne ou une estimation ; le JSON
  écrit par le pipeline est strict (`allow_nan=False`) et une valeur non finie arrête la mise à jour en nommant son
  chemin. Aucune archive de données n'est publiée sans `scripts/release.py validate` (READY, DEGRADED, BLOCKED), et
  jamais par `gh release upload --clobber` : la publication passe par `release.py publish` ou `patch`. Le pipeline
  ne met en parallèle que des travaux indépendants (`scripts/parallel.py`) : le nombre de processus change la durée,
  jamais un fichier, et un test compare un processus à plusieurs.
- **Aucun score n'est un verdict.** Un résultat négatif est un résultat valide et reste documenté. Le marché
  de clôture est la référence des prévisions ; la validation est hors échantillon et point-in-time.
- **Langue.** Interface, commits, PR et docs de travail en français ; nombres au format `fr-FR`.
  Docs de travail = `docs/roadmap.md`, `docs/betting-lab.md`, `CLAUDE.md`, `docs/agents/`, les skills de `.claude/`. Le README et
  les docs de méthodologie (`docs/methodology.md`, `tactical-roles.md`, `recruitment-model.md`, `forecast-research.md`,
  `ai-reports.md`, `deployment.md`, `data-*.md`, `design-system.md`, `laboratory.md`, `player-value-index.md`, les docs de `brand/`, `docs/phase-5d/`, `docs/phase-5d-r/`, `docs/phase-5g/`, `docs/phase-5h/` et `docs/launch/`) restent en anglais. On ne traduit
  pas un document existant d'une langue vers l'autre.

## Méthode de travail (une page ou un module)

1. Audit en lecture seule : constats classés P0 à P3, chacun reproduit sur données réelles.
2. Mesures avant / après (temps, poids, effectifs concernés).
3. Phase fiabilité : calculs, données absentes, populations comparables. Pas d'UX.
4. Phase UX : structure, responsive 320 → 1600 px, clavier, performance. Aucun calcul touché.
5. Contrôle dans un vrai navigateur (build de production).
6. Tests (voir plus bas) et un test de non-régression par bogue confirmé.
7. Passe de fermeture : derniers points, limites documentées.
8. Gel : la page rejoint la liste des pages gelées.

Une page gelée ne change que pour un bogue réel, la régression d'un composant partagé ou une évolution
explicitement demandée. Liste à jour : [`.claude/skills/frontend-quality/SKILL.md`](.claude/skills/frontend-quality/SKILL.md)
(skill à suivre avant toute modification visible). État des autres modules : [roadmap](docs/roadmap.md).

## Carte du dépôt

| Dossier | Contenu |
|---|---|
| `App.tsx`, `components/`, `hooks/`, `utils/`, `services/` | App React ; `components/ui` = primitives partagées ; `components/brand` = logo Tessera ; `components/Layout.tsx` + `components/shell/` = coque (navigation, tiroir, en-tête) ; `components/PlayerList.tsx` + `components/players/` = Base joueurs, moteur dans `utils/playerTable.ts` ; `components/Watchlist.tsx` + `components/watchlist/` = Liste de suivi ; `components/ScoutReport.tsx` + `components/reports/` = Rapports de scouting, PDF par `utils/scoutReportExport.ts` (moteur chargé au premier export) ; `components/auth/` = pages de connexion et de compte (bundle public `login.html`, formulaires React Hook Form, aucun code ni donnée de l'application) ; `components/site/` = pages publiques (accueil, fonctionnalités, offres tirées du catalogue des droits, aide, projets de pages légales), rendues par le serveur (`server/site/`, gabarit `site.html`, script `site.ts` sans code de l'application, feuille de base propre `styles/site-base.css` compilée par `tailwind.site.config.js` : un fichier qui écrit du balisage public figure dans `SITE_CONTENT`) ; primitives dans `primitives.tsx`, exemples fictifs seulement dans `synthetic.ts`, animations en CSS sous `prefers-reduced-motion: no-preference` dans une zone `data-motion` |
| `styles/`, `theme/` | Feuille de style et thème : couleurs, polices et graphiques tirés des jetons de `brand/` (aucune couleur écrite ici) ; thèmes sombre (défaut) et clair, `theme/boot.js` avant le premier rendu ; polices servies par l'application (`styles/fonts/`) ; [docs/design-system.md](docs/design-system.md) |
| `server/` | Serveur privé (session, `/data`, `/cdn`, `/api/*`), fonctions IA (Claude en tête, Gemini en secours) ; `server/db/` accès à la base SaaS, `config.ts`, `readiness.ts`, `monitoring.ts` |
| `db/migrations/` | Migrations SQL de la base SaaS (Supabase, schéma `tessera`), non destructives ; [docs/database.md](docs/database.md) |
| `server/account/` | Comptes clients Supabase Auth (cookies HttpOnly, vérification des jetons, propriétaire, outil d'administration), derrière `TESSERA_AUTH_MODE` ; [docs/authentication.md](docs/authentication.md) |
| `server/site/` | Pages publiques rendues par le serveur : en-tête par route, données structurées, `robots.txt`, `sitemap.xml`, indexation fermée sauf `TESSERA_SITE_INDEXING=on`, typographie française posée au rendu (`typography.ts`), contact seulement avec `TESSERA_CONTACT_EMAIL`, mesure d'audience désactivée sauf `TESSERA_ANALYTICS` (`analyticsConfig.ts`) ; contrôle navigateur `npm run check:site` (axe, aucune requête hors origine, mouvement réduit, cibles, Lighthouse CI en CI) ; [docs/phase-5d/](docs/phase-5d/final-report.md), langage visuel et accueil : [docs/phase-5d-r/](docs/phase-5d-r/final-report.md) |
| `server/launch/` | Portes de lancement commercial (phase 5E) et registre des droits des données (phase 5F, `dataRights.ts`, `docs/launch/data-rights.json`) : validation du registre `docs/launch/launch-gates.json`, identité légale publiable, verdict `npm run check:launch` ; aucun PASS juridique, fiscal, de prix, de marque, de droits ou Stripe live sans approbation écrite ; [docs/launch/](docs/launch/PHASE_5E_LAUNCH_GATES.md) |
| `server/entitlements/` | Offres et droits (catalogue `plans.ts`, fichiers `/data` selon l'offre, quotas IA en base), derrière `TESSERA_ENTITLEMENTS` ; le propriétaire n'est pas une offre ; [docs/entitlements.md](docs/entitlements.md) |
| `server/billing/` | Facturation Stripe en mode essai seulement (souscription, portail, webhooks vérifiés, état relu chez Stripe, règle des statuts `policy.ts`), derrière `TESSERA_BILLING` (désactivée par défaut) ; seul `stripeGateway.ts` importe le SDK ; [docs/billing.md](docs/billing.md) |
| `scripts/` | Pipeline Python : `prepare_data.py`, `models.py`, `lab.py`, `backtest/` (prévisions), `betting/` (Labo paris), `tpvi.py` + `plus_minus.py` + `prepare_tpvi.py` (indice de valeur sportive, réservé au propriétaire, sans donnée Transfermarkt ni WhoScored ; [docs/player-value-index.md](docs/player-value-index.md)), `tpvi_hybrid.py` + `prepare_tpvi_hybrid.py` (étude de l'hybride indice + note du fournisseur : rapport de recherche seulement, l'indice v1.0 n'y est jamais modifié), `release.py` (validation de l'archive de données, manifeste, publication par bascule, retour arrière, contrôle « source inchangée » avant tout calcul ; [docs/data-pipeline.md](docs/data-pipeline.md)), `parallel.py` (travaux indépendants répartis entre processus, résultats repris dans l'ordre des demandes : `--jobs 1` donne les mêmes fichiers), `sources/` (phase 5G : registre des sources, adaptateurs PitchAPI, Wikidata, openfootball et Pappalardo, zone brute versionnée, table d'identités, comparaison en mode fantôme derrière `TESSERA_SOURCES`, jamais lu par la release ; [docs/phase-5g/](docs/phase-5g/final-report.md) ; phase 5H : biographies Wikidata comparées à la release, références classées, copie candidate derrière `TESSERA_BIOGRAPHY`, jamais branchée ; [docs/phase-5h/](docs/phase-5h/final-report.md)), `tests/` (unittest) |
| `docs/` | Méthodologie, modèles, déploiement, Labo paris ; `docs/launch/` : préparation au lancement (audit, sécurité ASVS, observabilité, registre des traitements, droits des personnes, provenance des données, Stripe live) ; `docs/agents/` : emploi des skills externes facultatifs |
| `brand/` | Identité Tessera : jetons DTCG canoniques (`tokens/tessera.tokens.json`, seule source des couleurs et de la typographie de l'application depuis la phase 5C.1), `DESIGN.md`, logos, livre de marque, modèles ; fichiers dérivés générés par `npm run brand:build` (CSS, Tailwind, `theme/tokens.generated.ts`, `theme/boot.js`, `components/brand/logo.generated.ts`), jamais modifiés à la main ; [brand/README.md](brand/README.md) |
| `.github/workflows/` | Données (lundi et vendredi ; rien n'est publié sans `release.py validate`), suivi quotidien de la fraîcheur de l'archive en ligne (`data-freshness.yml`), cotes de recherche, cycle quotidien du Labo paris, `ci.yml` (audit npm de production, types, Vitest, build, unittest, pages publiques dans Chromium avec axe et Lighthouse CI, et chaîne d'approvisionnement : secrets sur tout l'historique, audit npm bloquant, SBOM, revue des dépendances si la variable `DEPENDENCY_REVIEW=on` est posée, à chaque PR) ; `.github/dependabot.yml` : mises à jour npm et Actions groupées |

## Commandes

```bash
npm run data:pull          # données privées (gh connecté avec accès au dépôt de données)
npm run dev                # http://localhost:3000
npx tsc --noEmit -p .
npm test                   # Vitest
npm run test:data          # Python (unittest)
python3 scripts/release.py status    # archive de données en ligne : état, dates (collecte, dernier match, génération, publication), volumes ; validate / publish / patch / rollback : docs/data-pipeline.md
python3 scripts/prepare_data.py --jobs 1   # préparation dans un seul processus (référence ; défaut : un processus par cœur, quatre au plus, ou SCOUTVISION_JOBS) ; mêmes fichiers à l'octet près
TESSERA_SOURCES=shadow npm run data:sources -- shadow --competition ENG --league <id> --season 2025-26 --api-season 2025/2026   # comparaison en mode fantôme (phase 5G ; registry et baseline sans drapeau)
TESSERA_SOURCES=shadow npm run data:sources -- biography   # biographies Wikidata comparées à la release (phase 5H ; environ sept minutes sans cache), puis biography-rollback
npm run data:tpvi          # indice de valeur sportive : public/data/lab/tpvi (après les données ; archives PitchAPI en cache)
npm run research:tpvi-hybrid   # étude de l'hybride indice + note du fournisseur : public/data/lab/tpvi-hybrid/research.json (à la demande, environ quatre minutes)
npm run brand:build        # identité Tessera : régénère brand/ et les modules de thème de l'application depuis les jetons (-- --check en contrôle)
npm run build              # client + serveur SSR ; supprimer dist/ et dist-server/ ensuite
npm run verify:entitlements -- https://<instance> --expect <off|free|pro|owner>   # contrôle d'une instance avec un compte (identifiants sur l'entrée standard)
npm run check:site -- http://localhost:10000   # pages publiques dans Chromium : axe WCAG 2.2 AA, clavier, thèmes, 320 → 1 600 px, métadonnées (après build ; node scripts/serve_public_build.mjs sert le build avec des identifiants jetables)
npm run check:launch       # verdict des portes de lancement (code 1 tant que le GO et l'identité légale manquent ; node dist-server/launch.js sur l'instance)
npm run check:secrets      # secrets probables dans les fichiers suivis (-- --history : tout l'historique) ; valeurs jamais affichées
node scripts/supabase_auth_check.mjs   # Supabase Auth comparé au dépôt, lecture seule (essai à blanc sans SUPABASE_ACCESS_TOKEN)
npm run db:migrate         # migrations sur DATABASE_URL (base locale ou de test, jamais la production à la main)
node dist-server/admin.js show <e-mail|uuid>   # comptes : activate / suspend / grant-owner <uuid> --by <nom> ; offres : plan <uuid> <free|pro> --by <nom>, plan-clear <uuid> ; facturation : billing / billing-sync / billing-unlink <uuid>, billing-reconcile <stale|all>, billing-check stripe (heroku run en production)
```

## Livraison

- Un sujet par PR ; un commit ne mélange pas déplacement de fichiers et changement de contenu.
- Si un chiffre, un comportement ou une règle change : mettre à jour la doc concernée (`docs/`, README,
  skill) dans la même PR.
- Correction de CI : reproduire l'étape en local, écrire d'abord un test qui échoue, puis corriger.
- Un test ne dépend jamais de la date du jour : horloge figée (vi.setSystemTime, ou date injectée côté Python).
- En cas de doute sur le périmètre, demander plutôt que trancher.

## Agent skills

Skills externes facultatifs (plugin `mattpocock-skills`, portée utilisateur). Présents : méthode de travail, jamais
autorisation ; ce fichier, les skills du projet et le mandat du Product Owner l'emportent. Absents (cas courant d'une
session cloud) : la tâche continue avec ce fichier et les skills du projet, sans rien installer ni copier dans
`.claude/skills`. Conditions d'emploi : `docs/agents/skills.md`.

### Issue tracker

Issues GitHub de ce dépôt public ; rien n'y est créé, commenté ni étiqueté sans demande du Product Owner. Voir
`docs/agents/issue-tracker.md`.

### Triage labels

Vocabulaire par défaut du plugin ; seul `wontfix` existe, les autres ne se créent que sur demande. Voir
`docs/agents/triage-labels.md`.

### Domain docs

Contexte unique : `GLOSSARY.md` à la racine (créé au premier terme tranché) ; les décisions vont dans le tableau
« Décisions » de `docs/roadmap.md`. Voir `docs/agents/domain.md`.
