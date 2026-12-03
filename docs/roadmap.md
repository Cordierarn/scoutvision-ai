# Roadmap et décisions

État des chantiers, décisions du propriétaire et idées reportées. Ce fichier ne répète pas la méthodologie
(voir les autres documents de `docs/`) : il dit où en est chaque partie et pourquoi.

## État des modules (6 novembre 2026)

| Module | État | Référence |
|---|---|---|
| Layout / navigation | Gelé | `.claude/skills/frontend-quality/SKILL.md` |
| Base joueurs | Gelé | idem |
| Fiche joueur | Gelé | idem |
| Chasseur de pépites | Gelé | idem, [tactical-roles](tactical-roles.md) |
| Comparaison | Gelé | idem |
| Joueurs similaires | Gelé | idem, [methodology](methodology.md#similar-players) |
| Analyse d'équipe | Gelé | idem, [methodology](methodology.md#team-analysis) |
| Recrutement | Gelé | idem, [recruitment-model](recruitment-model.md) |
| Pronostics : Simulateur de saison, Modèle vs marché, Méthode & fiabilité | Gelé | [forecast-research](forecast-research.md) |
| Pronostics : Matchs à venir (suggestions), Suivi des paris, Mon test | **En cours** (Labo paris) | [betting-lab](betting-lab.md) |
| Rapports de scouting | V1 livrée ; direction artistique du PDF en pause | [ai-reports](ai-reports.md#scouting-dossiers-local-v1) |
| Comptes clients (Supabase Auth) | Livrés derrière `TESSERA_AUTH_MODE` ; production en `supabase_test` (validation des comptes, aucun accès aux données) ; liens des modèles d'e-mail par défaut pris en charge (PKCE côté serveur) | [authentication](authentication.md) |
| Laboratoire | Stand-by | [laboratory](laboratory.md) |
| Indice de valeur sportive (TPVI) | Recherche réservée au propriétaire : `tpvi-1.0.0` livré dans le pipeline, validé avec limites, **non relié au Recrutement**, dans aucune offre ; hybride avec la note du fournisseur étudié (`tpvi-hybrid-0.1.0`) et **non retenu** | [player-value-index](player-value-index.md) |
| Liste de suivi | Stand-by | — |
| Identité visuelle « Tessera » | Stand-by (essai jamais fusionné, conservé dans l'historique du tag `archive/claude/pensive-bardeen-m1ytw6`, commit 0a744e4) | — |
| Page « Labo marché » (expériences « battre le marché », `components/lab/MarketLabPage.tsx`, `scripts/prepare_market_lab.py`) | Stand-by (jamais fusionnée, conservée à la pointe du tag `archive/claude/pensive-bardeen-m1ytw6`) | [laboratory](laboratory.md) |

Le Labo paris n'a pas encore suivi la méthode complète (audit, fermeture, gel) : c'est la prochaine étape
avant de le considérer comme stable.

Audit du Labo paris (6 novembre) : règlement des mi-temps et clôture faussés, aucune preuve d'avantage à ce stade ;
décision de suite après re-mesure. Re-mesure faite : Ancien moteur et Exploratoire retirés (tableau des décisions).

## Décisions

| Date | Décision | Raison |
|---|---|---|
| 2026-10-28 | Une seule source pour les rôles (`utils/rolePresets.ts`), 11 presets recalibrés | Indice identique dans la fiche, le Chasseur et le Recrutement |
| 2026-10-29 | Recrutement : classement sur la seule projection sportive ; complémentarité lue à part ; incertitude = erreur historique, jamais « ± » | Pas de score global qui mélange des grandeurs non comparables |
| 2026-10-30 | Instance privée sur un serveur Node : l'app, `/data`, `/cdn` et `/api` derrière la session | Un écran de connexion côté navigateur ne protège pas les données |
| 2026-11-02 | Pronostics gelé : le marché de clôture reste plus précis que les modèles sportifs testés (poids optimal du modèle dans le mélange : 0) ; pas de recherche de rentabilité sur ces modèles | Résultat négatif conservé et affiché comme tel |
| 2026-11-02 | Ouverture du Labo paris, seul module autorisé à afficher cotes, mises et bankroll | La recherche de rentabilité est l'objectif du module, assumé par le propriétaire. Elle s'appuie sur une nouvelle source (cotes Winamax horodatées avant le match, puis référence sharp Pinnacle et Betfair) et non sur les seuls modèles sportifs écartés le même jour. Les garde-fous restent : validation hors échantillon, coupe-circuit, résultat négatif affiché comme tel |
| 2026-11-05 | Coupe-circuit « pas de pari » : un pari n'est validé que s'il passe la porte de validation face à la référence sharp | Le moteur seul surestime ses sélections ; la porte confirme w = 0 partout à ce jour |
| 2026-11-05 | Profils « Exploratoire » puis « Ancien moteur » : publiés et suivis, explicitement non validés (retirés le 2026-11-06) | Observer sur données réelles sans les présenter comme des paris validés |
| 2026-11-05 | Fonctions IA : Claude en tête, Gemini en secours | Meilleure qualité de rédaction constatée par le propriétaire, qui dispose d'une clé API Anthropic ; Gemini reste en secours |
| 2026-11-06 | Profils « Ancien moteur » et « Exploratoire » retirés : Ancien moteur partout (publication, journal à venir, export, interface, Mon test, prompt de l'IA), Exploratoire de la publication, de l'affichage et du prompt de l'IA (donc ni journalisé ni exporté, et refusé par Mon test) ; le journal déjà écrit reste immuable ; Mon test limité aux profils validés ; Sûr, Équilibré, Grosse cote inchangés | Ancien moteur : rejeu nettement négatif, intervalle entièrement sous zéro, et les soirées gagnantes qui l'avaient motivé venaient du règlement faux des mi-temps. Exploratoire : rejeu négatif, CLV négatif de l'ordre de la marge |
| 2026-11-06 | Critère d'arrêt du Labo paris : Contrôle le vendredi 18 décembre 2026. On ne compte que les paris passés par le coupe-circuit, publiés depuis le 5 novembre 2026, en sélections distinctes des trois profils validés réunis (une même sélection match:marché:issue publiée dans plusieurs profils compte une fois). Si moins de 30 paris sont réglés, OU si l'intervalle à 95 % par grappes de match du CLV face à la référence sharp n'est pas entièrement positif, le Labo passe en stand-by. Ce critère ne se modifie pas après coup. | Juger le module sur un critère écrit d'avance, face à la référence sharp, jamais sur des soirées gagnantes ni sur le rejeu seul ; un résultat négatif est un résultat |
| 2026-12-01 | Transformation SaaS, Phase 1 : hygiène de sécurité (dépendances, CSV, limite IA, Dependabot, audit en CI) | Base saine avant l'infrastructure SaaS, sans changement fonctionnel |
| 2026-12-01 | Phase 2 : base SaaS Supabase Postgres (UE), accès serveur uniquement (`server/db/`, client `postgres`, sans ORM), schéma privé `tessera`, migrations SQL non destructives appliquées en phase de release Heroku | Données clients séparées des données football (qui restent hors base) ; aucune table métier avant la fonction qui en a besoin |
| 2026-12-01 | Phase 2 : `/readyz` (disponibilité) à côté de `/healthz` ; la base reste facultative tant qu'aucune fonction client n'en dépend (`TESSERA_DATABASE_REQUIRED` à activer en Phase 3) | Une panne de la base ne coupe pas l'application football |
| 2026-12-01 | Phase 2 : suivi des erreurs Sentry (UE) facultatif, sur `@sentry/core` seul ; erreurs du navigateur relayées par le serveur (`/api/client-errors`) | Pas de service tiers ni de DSN dans le navigateur ; `@sentry/node` écarté (77 Mo de dépendances) |
| 2026-12-02 | Phase 3 : comptes clients Supabase Auth gérés par le serveur (cookies HttpOnly, jetons vérifiés localement par JWKS, sessions vérifiées dans auth.sessions), sans @supabase/ssr ; modes `legacy` / `supabase_test` / `supabase`, production en `legacy`, retour arrière par variable | Aucun jeton dans le navigateur ; bascule contrôlée et réversible ; aucune activation automatique |
| 2026-12-02 | Inscription : compte « en attente » sans accès aux données ; activation et propriétaire par l'outil d'administration, par uuid seulement, un seul propriétaire | Une inscription n'ouvre jamais les données football ni les fonctions privées |
| 2026-12-02 | Laboratoire réservé au propriétaire, comme Pronostics et le Labo paris, pour tout autre rôle (compte pro historique compris) | Décision produit : fonctions internes non commercialisées |
| 2026-12-02 | Stockage local du navigateur séparé par compte (`services/userStorage.ts`) ; le propriétaire historique garde ses clés, copie unique pour son compte Supabase | Pas de partage de données entre comptes d'un même navigateur, sans perte de données |
| 2026-12-03 | Phase 3.3 : liens des modèles d'e-mail par défaut de Supabase en flux PKCE, vérificateur gardé (chiffré, usage unique) par le serveur dans `tessera.auth_flows` ; flux implicite refusé (jetons dans le fragment de l'URL) ; liens `token_hash` toujours acceptés | Aucun jeton lisible par le navigateur sans modèle d'e-mail personnalisé ; limite acceptée : lien de récupération à ouvrir dans les 5 minutes |
| 2026-12-03 | Phase 3.4 (audit avant bascule) : changement de mot de passe réservé à une session ouverte par un lien d'e-mail depuis moins de 15 minutes (`amr` du jeton vérifié) ; clés de signature injoignables = accès refusé sans déconnexion ; ancienne clé `service_role` (JWT) refusée au démarrage | Une session détournée ne permet pas de s'approprier un compte ; une panne de Supabase Auth ne déconnecte personne ; la bascule vers `supabase` reste une décision explicite (procédure : [authentication](authentication.md#activation-runbook)) |
| 2026-12-03 | Phase 4A : offres Free et Pro dans un catalogue versionné (`server/entitlements/`), droits calculés par le serveur ; le propriétaire n'est pas une offre (aucune lecture en base, aucun quota) et Pronostics, Labo paris et Laboratoire ne peuvent figurer dans aucune offre ; sans facturation, attribution par l'outil d'administration | La facturation à venir n'aura qu'à écrire `tessera.plan_assignments` ; aucun prix ni fournisseur de paiement dans les règles d'accès |
| 2026-12-03 | Phase 4A : la restriction d'une offre porte sur les fichiers remis par le serveur (liste d'autorisation de `/data`, saisons, compétitions, lignes filtrées, champs de marché retenus), pas sur l'interface ; le masquage d'un bouton est un confort | Toutes les analyses tournent dans le navigateur : seul ce qui n'est pas remis est protégé. Pipeline et calculs inchangés, aucune donnée football en base |
| 2026-12-03 | Phase 4A : quota IA persistant en base (jour et mois, Europe/Paris), réservation atomique avant l'appel au fournisseur, remboursement de tout appel non abouti, plafond quotidien global | Un redémarrage, plusieurs onglets ou des requêtes simultanées ne contournent pas la limite ; le coût reste borné |
| 2026-12-03 | Phase 4A livrée inactive : `TESSERA_ENTITLEMENTS=off` par défaut, `enforce` par décision explicite ; contenu de Free (dernière saison, cinq championnats, sans IA, export, recrutement ni valeurs de marché) et de Pro (20 analyses IA par jour, 200 par mois) provisoire | Aucun changement en production sans décision ; les contenus des offres sont des choix produit à valider ([entitlements](entitlements.md)) |
| 2026-12-03 | Phase 4A.1 : une fonction qui dépend d'une source tierce dont le droit de redistribution n'est pas confirmé (`transfermarkt` : valeurs de marché, contrats, valeur estimée, Recrutement) est retenue pour tout compte client, quelle que soit l'offre, tant que `TESSERA_DATA_RIGHTS` ne la déclare pas ; le propriétaire n'est pas concerné ; catalogue en version 2 | Pouvoir remettre une donnée n'est pas avoir le droit de la revendre : le blocage est appliqué par le serveur, pas seulement noté. Aucune fonction retirée ni recalculée |
| 2026-12-03 | Phase 4A.1 : l'activation de `enforce` en production reste un geste d'opérateur sur décision explicite, contrôlé de l'extérieur par `npm run verify:entitlements` (compte client d'essai créé dans Supabase puis activé par l'outil d'administration ; jamais le compte du propriétaire) | La séquence complète (off, enforce, Free, Pro, quotas, retour à Free, retour à off) a été répétée sur le build de production ; l'état de la production ne se déduit pas d'un déploiement ([procédure](entitlements.md#activation-procedure)) |
| 2026-12-03 | Phase 4A.2 (audit, rien de modifié) : la valeur estimée actuelle est une régression sur les valeurs Transfermarkt d'une seule date ; aucun modèle monétaire indépendant n'est possible sans cible monétaire aux droits vérifiés | 89 % des dates de naissance viennent aussi de Transfermarkt et une partie de l'historique avancé est reconstruite depuis WhoScored : l'indépendance se contrôle sur la lignée, pas sur le nom des colonnes |
| 2026-12-03 | Phase 4A.3 : indice de valeur sportive TPVI (`scripts/tpvi.py`), de 0 à 100, sans aucune donnée Transfermarkt ni WhoScored ; poids appris sur le plus-minus de la saison entre coéquipiers, fiabilité par moitiés de saison, niveau des compétitions par les joueurs présents dans deux compétitions ; paramètres d'une saison ajustés sur les saisons ≤ S | Un indice sportif défendable précède tout modèle monétaire ; aucun poids fixé à la main, aucune saison future dans une note passée |
| 2026-12-03 | TPVI : pas de composante d'âge ni de potentiel, gardiens non notés, note de match du fournisseur écartée des entrées | Âge : aucune source indépendante ; gardiens : fiabilité des buts évités 0,03 entre moitiés de saison ; note : formule non publiée, gardée comme référence externe |
| 2026-12-03 | TPVI validé avec limites : meilleur que xG + xA, valeur des actions, buts + passes et minutes sur chaque critère (impact de la saison suivante 0,24 contre 0,17 au mieux), intervalles calibrés (78,5 % pour 80 %), mais pas meilleur que la note du fournisseur pour les joueurs qui changent de club (0,14 contre 0,17) | Résultat négatif documenté ; l'indice reste un artefact de recherche du propriétaire (`/data/lab/tpvi`), le Recrutement et sa retenue `transfermarkt` ne changent pas |
| 2026-12-03 | Phase 4A.4 : hybride de l'indice et de la note de match du fournisseur étudié (`scripts/tpvi_hybrid.py`, rapport `lab/tpvi-hybrid/research.json`) ; **`tpvi-1.0.0` conservé**, règle de décision fixée avant les résultats et calculée par le code | Gain réel mais faible sur l'impact de la saison suivante : + 0,027 [+ 0,020 ; + 0,034] sur 15 368 cas, + 0,036 [+ 0,023 ; + 0,050] sur 4 224 changements de club, aucun segment dégradé. Quatre critères sur six non remplis : le gain des joueurs transférés n'est plus établi une fois la force de la nouvelle équipe retirée (+ 0,013 [− 0,002 ; + 0,027]) ; note absente pour 38 à 44 % des lignes récentes (86 % au niveau 4 en 2024-25), d'où deux formules sur une même échelle ; formule non publiée et droit de redistribution non confirmé ; intervalles un peu trop étroits (77,3 % pour 80 %, contre 79,8 %) |
| 2026-12-03 | TPVI hybride : aucune variante apprise ou par contexte (poste, niveau, changements de club) retenue | Aucune ne dépasse l'hybride à parts égales (écarts de − 0,007 à + 0,005, intervalles contenant 0) ; les poids appris dérivent d'une saison à l'autre et convergent vers les parts égales |
| 2026-12-03 | Note du fournisseur : jamais comparée brute entre compétitions ; piste notée, non réalisée : poids appris sur la note et appliqués aux statistiques déjà lues | Moyenne identique à tous les niveaux (7,04) : la note est relative au match ; elle suit le résultat (r 0,55 avec l'écart de buts). De 61 à 83 % de la note se reconstruit avec les statistiques de l'indice, et cette reconstruction apporte l'essentiel du gain (+ 0,022 sur toutes les lignes, y compris sans note) ; trouvée après lecture des résultats, elle demande sa propre validation préenregistrée |
| 2026-12-03 | Gardiens : toujours exclus de l'indice après étude dédiée (treize indicateurs, 2 144 paires de saisons) | Buts évités : fiabilité 0,13 entre moitiés de saison, 0,06 d'une saison à l'autre, 0,02 après un changement de club ; arrêts et buts encaissés décrivent la défense ; relances et jeu aérien stables mais sans lien avec les buts évités ; plus-minus indissociable de l'équipe (r 0,68) : aucun critère de validation |
| 2026-12-03 | Phase 4B : facturation Stripe (`server/billing/`), **mode essai seulement**, désactivée par défaut (`TESSERA_BILLING=off`) ; Checkout et portail hébergés par Stripe, sessions créées par le serveur pour le compte de la session ; souscription réservée à une liste de comptes d'essai | Aucun paiement réel possible : clés et objets du mode réel refusés ; activation et passage au réel sont des décisions séparées ([billing](billing.md#test-mode-activation-checklist)) |
| 2026-12-03 | Phase 4B : un événement Stripe ne porte aucun état ; il déclenche la relecture complète des abonnements du client chez Stripe, écrite dans une transaction où une lecture plus ancienne n'écrase jamais une plus récente ; identifiants d'événements dédoublonnés ; rapprochement au retour de paiement, à la consultation du compte, toutes les heures et par l'outil d'administration | Doublons, rejeux et désordre sans effet ; un événement perdu est rattrapé. Modèle de open-saas retenu, application du contenu des événements (paykit) écartée |
| 2026-12-03 | Phase 4B : droits déduits à la lecture de l'état synchronisé (pas d'écriture dans `plan_assignments`) ; actif et essai jusqu'à la fin de période plus 24 h, impayé de renouvellement 3 jours, tout autre statut ou prix inconnu : Free ; catalogue en version 3 | Règle prudente : chaque droit issu de la facturation a une échéance, aucun accès Pro sans état connu. Le propriétaire ne souscrit jamais et aucun abonnement n'ouvre Pronostics, Labo paris ni Laboratoire |
| 2026-12-03 | TPVI : **pas prêt pour une intégration au Recrutement** ; plan technique documenté, rien d'activé | Droit de revente des dérivés PitchAPI non confirmé, prédiction faible après un changement de club (0,13), gardiens exclus, aucune date de naissance indépendante ; l'indice n'est jamais une valeur en euros et ne sert à calculer aucune indemnité |

## Idées reportées

**Prévisions et Labo paris**
- Vrai mode « Actuel » 2026-27 dans le Simulateur (artefact strict complet requis).
- Formats de ligue complexes (MLS, ligues à split ou playoffs, coupes) et règles de départage complètes.
- Calibration plus riche ; BTTS si une source fiable existe.
- Composition probable avant H−1, Betfair après commission, décorrélation des paris d'une même soirée.
- Clôture Pinnacle de football-data pour affiner le CLV des ligues principales.

**Rapports de scouting**
- Direction artistique finale du PDF (maquette Figma).
- Vidéo, collaboration, synchronisation hors du navigateur.

**Produit**
- Reprise du Laboratoire et de la Liste de suivi avec la méthode complète.
- Décision sur l'identité visuelle « Tessera ».
