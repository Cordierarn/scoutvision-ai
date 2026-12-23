# Documents de domaine

Comment les skills du plugin `mattpocock-skills` lisent le vocabulaire et les décisions de ce dépôt.

## À lire avant d'explorer

- `CLAUDE.md` (règles non négociables, carte du dépôt) et, selon la zone, le skill du projet : `betting-lab`,
  `frontend-quality`.
- `GLOSSARY.md` à la racine, s'il existe (contexte unique). Absent : continuer sans le signaler.
- Le tableau « Décisions » de `docs/roadmap.md` : il tient lieu d'ADR. Il n'y a pas de dossier `docs/adr/`.
- La doc de méthodologie de la zone touchée (`docs/methodology.md`, `docs/data-pipeline.md`, `docs/entitlements.md`,
  `docs/billing.md`, `docs/launch/`…).

## Écrire

- **Glossaire.** `GLOSSARY.md` est créé au premier terme tranché, en français, sans détail d'implémentation. Un terme
  n'y entre qu'avec l'accord du Product Owner (c'est une modification du dépôt). Le glossaire nomme, il ne calcule
  pas : aucune formule, aucun seuil, aucun poids de modèle.
- **Décisions.** Une décision difficile à défaire, surprenante sans contexte et issue d'un vrai arbitrage s'ajoute comme
  une ligne datée du tableau « Décisions » de `docs/roadmap.md` (date, décision, raison), dans la PR qui l'applique.
- Les docs de méthodologie restent en anglais, les docs de travail en français ; on ne traduit pas un document existant.

## Employer le vocabulaire

Un titre, une hypothèse, un nom de test ou une proposition reprend le terme du glossaire et des docs, pas un synonyme.
Un concept sans terme établi se signale (candidat pour `/domain-modeling`) au lieu d'être nommé à la volée.

## Signaler les contradictions

Une proposition qui contredit une ligne du tableau « Décisions » ou une règle de `CLAUDE.md` le dit explicitement et
s'arrête : c'est au Product Owner de rouvrir la décision.
