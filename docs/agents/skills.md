# Skills externes : conditions d'emploi

Plugin `mattpocock-skills` (marketplace officiel `claude-plugins-official`), installé par le Product Owner en portée
utilisateur. Source unique : le plugin ; `.claude/skills` ne contient que les skills du projet, `betting-lab` et
`frontend-quality`, que rien ici ne remplace.

## Facultatifs

Ces skills sont une aide, pas une dépendance. Une session les voit si leurs noms figurent dans sa liste de skills
(`mattpocock-skills:…`).

- **Plugin présent** : les conditions ci-dessous s'appliquent.
- **Plugin absent** (cas courant d'une session cloud, dont le conteneur repart de zéro) : la tâche se poursuit avec
  `CLAUDE.md`, les skills du projet et les fichiers de ce dossier, qui se lisent sans le plugin. L'absence n'est ni un
  blocage ni un sujet à signaler. L'installation reste une décision du Product Owner : une session n'installe pas le
  plugin de sa propre initiative et n'en copie aucun skill dans le dépôt.

Sans le plugin, les mêmes exigences tiennent par `CLAUDE.md` : reproduire avant de corriger, test qui échoue d'abord,
un test de non-régression par bogue confirmé, revue avant PR (revue intégrée de Claude Code), doc mise à jour dans la
même PR.

## Ordre de priorité

1. Le mandat du Product Owner dans la conversation.
2. `CLAUDE.md`, puis les skills du projet et les docs de la zone touchée.
3. Un skill externe.

Un skill externe est une méthode, jamais une autorisation. S'il demande une action que le rang 1 ou 2 n'autorise pas
(commit, push, PR, issue, label, fusion, secret, instrumentation de la production, changement de périmètre), l'action
n'a pas lieu : on s'arrête, on dit pourquoi, on demande.

## Zones qu'un skill ne touche que sur mandat qui les nomme

`CLAUDE.md` en fixe les règles ; cette liste dit seulement où un skill s'arrête.

- les calculs football (formules, poids, seuils, percentiles, indices de rôle, similarité, prévisions, classements) ;
- les données : `public/data/`, archives, manifeste, publication (`scripts/release.py`), valeurs manquantes ;
- les droits Free, Pro et propriétaire (`server/entitlements/`, registre des droits) ;
- Supabase Auth, les migrations, Stripe ;
- les portes de lancement (`docs/launch/`, `npm run check:launch`) ;
- les pages gelées, les prompts d'IA versionnés, la configuration de production, les workflows qui portent des secrets ;
- la fusion et la mise en production : contrôles requis de `main`, fusion sur demande explicite seulement.

## Skills privilégiés

| Skill | Lancé par | Quand | Quand s'en passer | Adaptation à ce dépôt |
|---|---|---|---|---|
| `diagnosing-bugs` | Claude ou `/mattpocock-skills:diagnosing-bugs` | Bogue dont la cause ne se lit pas en une passe : échec inexpliqué, CI rouge non reproduite, écart entre deux sorties, régression de durée | Faute évidente, question de lecture de code | Boucle rouge avant toute hypothèse ; la boucle porte des noms fictifs, la confirmation se fait sur les données réelles, hors dépôt ; sorties expurgées (secret, nom réel, URL de production) ; instrumentation en local seulement ; la phase 5 produit le test de non-régression ; sans mandat de correction, on s'arrête au diagnostic |
| `code-review` (plugin) | `/mattpocock-skills:code-review <point fixe>` | Avant une PR, quand un mandat ou une spec écrite existe : conformité aux règles du dépôt et au mandat, dérive de périmètre | Recherche de bogues : revue intégrée de Claude Code (`/code-review`) | Lecture seule ; règles lues dans `CLAUDE.md`, les skills du projet, `docs/design-system.md` et la doc de la zone ; la spec est le mandat ou l'issue ; le rapport reste dans la conversation ; une « odeur » est un avis, à traiter hors des calculs football et des pages gelées |
| `tdd` | Claude ou `/mattpocock-skills:tdd` | Correction de bogue ou de CI, nouveau comportement du serveur ou du pipeline | Docs, style, refactor sans changement de comportement, pages gelées | Rouge avant vert ; valeur attendue indépendante du code ; horloge figée ; noms fictifs ; un test existant reste tel quel ; les points de test sont annoncés avant d'écrire, confirmés seulement si le périmètre est douteux |
| `handoff` | Product Owner (`/mattpocock-skills:handoff`) | Fin d'un mandat long, changement de sujet, avant une nouvelle session | Session courte | Écrit hors dépôt, dans le dossier temporaire (perdu à la fin d'une session cloud : le copier si besoin) ; renvoie aux PR, commits et docs au lieu de les recopier ; expurgé comme une sortie de diagnostic |
| `implement-spec` | Product Owner | Spec et tickets écrits et approuvés, travail découpable, hors zones ci-dessus | Correction urgente, changement d'une seule PR | Une branche d'intégration, celle désignée pour la session ; PR, fusion et fermeture de ticket sur demande ; un sujet par PR ; le coût (un sous-agent par ticket) est annoncé avant de lancer |
| `domain-modeling` | Claude ou `/mattpocock-skills:domain-modeling` | Un terme ambigu fait hésiter (deux mots pour une chose, un mot pour deux), ou une décision durable est prise | Simple lecture du vocabulaire | Voir `domain.md` |
| `retro` | Product Owner (`/mattpocock-skills:retro`) | Fin de mandat, ou après une erreur qu'un contrôle automatique aurait attrapée | Pendant le travail | Produit des propositions classées ; chaque changement de `CLAUDE.md`, d'un skill ou de la CI passe par une PR séparée, avec accord ; les règles non négociables restent |

Une tâche simple n'en charge aucun. Sinon un seul skill de méthode par tâche, sauf enchaînement naturel :
`diagnosing-bugs` puis `tdd` pour le test de non-régression, `code-review` avant la PR.

## Les autres skills : sur demande explicite

- `to-spec`, `to-tickets`, `triage`, `wayfinder` : ils écrivent sur un tracker public, voir `issue-tracker.md`.
- `implement` : son commit de fin de travail suit les règles de la session et du mandat.
- `pr` : gabarit de corps de PR (résumé visuel, preuve avant/après, risque de fusion), rédigé en français ; l'ouverture
  d'une PR reste une demande du Product Owner.
- `prototype` : hors pages gelées et hors branches de prototypes existantes.
- `research` : notes dans le dossier temporaire sauf demande ; sources autorisées seulement.
- `wizard` : script exécuté par un humain ; Stripe live, la production et les secrets existants restent hors champ.
- `improve-codebase-architecture`, `codebase-design`, `grilling`, `grill-me`, `grill-with-docs`, `teach`,
  `to-questionnaire`, `wait-what`, `ask-matt`, `writing-for-agents` : à la demande.
