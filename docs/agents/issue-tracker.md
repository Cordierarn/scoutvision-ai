# Suivi des tickets : GitHub

Les tickets et les specs de ce dépôt sont des issues GitHub de `Cordierarn/scoutvision-ai`. Ce fichier se lit avec ou
sans le plugin `mattpocock-skills` ; ses skills `to-spec`, `to-tickets`, `triage`, `wayfinder`, `implement`,
`implement-spec` et `code-review` s'y réfèrent.

## Règles propres à ce dépôt (elles passent avant tout skill)

- **Dépôt public.** Une issue, un commentaire ou un label est public dès sa création et le reste même supprimé. Aucun nom
  réel de joueur ou de club, aucune valeur, cote, résultat de bankroll, URL de production, secret ou extrait de données
  privées. Exemples : noms fictifs.
- **Rien n'est publié sans demande.** Créer, commenter, étiqueter, assigner ou fermer une issue ou une PR ne se fait que
  si le Product Owner l'a demandé dans la conversation en cours. Un skill qui dit « publie sur le tracker » s'arrête au
  brouillon affiché tant que cette demande manque.
- **Jamais dans un autre dépôt** : ni `mattpocock/skills`, ni le dépôt privé de données.
- **Une PR ne se crée, ne se fusionne et ne se ferme que sur demande** ; les contrôles requis de la branche `main` et les
  portes de lancement ne se contournent pas.
- Langue : français (titres, corps, commentaires).

## Commandes

Sur un poste où `gh` est connecté, les commandes habituelles conviennent (`gh issue create`, `gh issue view <n> --json
number,title,body,labels,comments`, `gh issue list`, `gh issue comment`, `gh issue edit --add-label`, `gh issue close`).

Dans une session cloud, GraphQL est refusé : utiliser l'API REST.

- **Lire** : `gh api repos/Cordierarn/scoutvision-ai/issues/<n>` et `.../issues/<n>/comments`.
- **Lister** : `gh api 'repos/Cordierarn/scoutvision-ai/issues?state=open&labels=<label>' --jq '.[] | select(.pull_request | not)'`.
- **Créer** : `gh api -X POST repos/Cordierarn/scoutvision-ai/issues -f title=… -f body=…` (corps dans un fichier : `-F body=@fichier`).
- **Commenter** : `gh api -X POST repos/Cordierarn/scoutvision-ai/issues/<n>/comments -f body=…`.
- **Étiqueter** : `gh api -X POST repos/Cordierarn/scoutvision-ai/issues/<n>/labels -f 'labels[]=<label>'`.
- **Fermer** : commenter d'abord, puis `gh api -X PATCH repos/Cordierarn/scoutvision-ai/issues/<n> -f state=closed`.
- **Sous-ticket** : `gh api -X POST repos/Cordierarn/scoutvision-ai/issues/<parent>/sub_issues -F sub_issue_id=<id>` (identifiant de base, `--jq .id`) ; à défaut, `Fait partie de #<parent>` en tête du corps.
- **Blocage** : `gh api -X POST repos/Cordierarn/scoutvision-ai/issues/<n>/dependencies/blocked_by -F issue_id=<id>` ; à défaut, une ligne `Bloqué par : #<n>` en tête du corps. Un ticket est libre quand tous ses bloqueurs sont fermés.

## Les PR comme file de demandes

**PRs as a request surface: no.** Les PR externes ne passent pas par `/triage`.

## Quand un skill dit « publie sur le tracker »

Afficher le brouillon ; créer l'issue seulement après la demande du Product Owner.

## Quand un skill dit « récupère le ticket »

Le lire comme indiqué ci-dessus. À défaut d'issue, la spec d'un travail est le mandat écrit du Product Owner dans la
conversation.
