# Lot 1B — Passe corrective ciblée

Branche : `cursor/sqlite-lot1-atomicity-7282`.
PR : #236.
HEAD audité du lot 1 : `6b41a2371566429f0e8b1622a4f243f6c89036be`.
Commit de reproduction, avant toute modification produit du lot 1B : `a28bf6a451390fc74b42a6c5d75943cdbc4ffc92`.
SHA de la correction : `876756c69fd5d9f513f15e4e939339078980772c`.
SHA de livraison : HEAD de cette branche après le commit qui ajoute ce rapport. Ce HEAD est reporté dans le corps de la PR.

Périmètre : les cinq contre-exemples du contre-audit du lot 1. L'architecture transactionnelle du lot 1 est conservée.
Le lot 2 n'est pas commencé. Aucune fusion, aucune APK, aucun `versionCode`, aucune activation SQLite, aucune intervention Pixel, aucune CI Android.

## 1. Reproductions avant correction

Journal : [`logs/reproduce-before.log`](logs/reproduce-before.log).
Script : [`scripts/lot1b-reproduce.mjs`](../../../../../../scripts/lot1b-reproduce.mjs).
Producteur de la bibliothèque ancienne : [`scripts/lot1b-produce-legacy.mjs`](../../../../../../scripts/lot1b-produce-legacy.mjs), révision `c219d2971683f373ca16f7535417f8043eb84f5d`.

| Défaut | Observation sur `6b41a237` |
| --- | --- |
| Sceaux anciens | Bibliothèque produite par le lot 0, génération `1`, sceaux `mutation.1.1`, `mutation.1.2`, `mutation.1.3`, `mutation_revision=3`, `mutation_revision.1` absent. Projection `live`. Le déplacement suivant lève `mutation_sequence_gap`. Les anciens sceaux restent. |
| Admission | Coupure au curseur 8/9. Huit parties visibles. Projection `import_pending`. `libraryRoute` reste `sqlite_v1`. Le renommage de `lot1b-0` réussit et la lecture renvoie `Visible during import`. La sauvegarde et le déplacement lèvent déjà `import_pending`. |
| Identité | Reprise après changement des en-têtes de la dernière partie : `resumeError` null, blanc stocké `Changed White`. |
| Rejeu | Rejeu avec un titre différent : aucune erreur, titre inchangé `Synth 70`, sceaux inchangés à 1. |
| Import invalide | Neuf parties, la dernière dans un dossier inexistant. Erreur `folder_not_found`, curseur 8/9, préfixe 8 conservé. Import corrigé : `import_conflict`. Mutation ordinaire : `import_pending`. |

## 2. Corrections

### Sceaux anciens — `publishedArchive.ts`

`mutationSequence` continue d'accepter une génération sans `mutation_revision.<generation>` lorsque les sceaux sont contigus et que la révision globale égale leur nombre.
`sealMutation` inscrit alors cette révision vérifiée dans `mutation_revision.<generation>`, puis l'avance avec le nouveau sceau.
Les valeurs des anciens sceaux ne sont pas réécrites. Aucune révision n'est remise à zéro. Un trou reste `mutation_sequence_gap`.

### Admission — `importAdmission.ts`, `publishedStore.ts`, `liveLibraryProjection.ts`

Contrat pendant un journal `import.journal.<generation>` ouvert :

- `libraryRoute` reste lisible.
- Les lecteurs, le renommage et les autres mutations consommateurs refusent `import_pending`.
- `publishedLibraryText`, la sauvegarde et `prepareWorkspaceRestore` refusent `import_pending` avant l'écriture de `restore_intent`.
- Le coordinateur d'import ouvre le store avec `importResume: true` et reprend uniquement le digest déjà journalisé.
- Aucune donnée ni intention n'est supprimée pour rouvrir l'admission.

### Identité — `importIdentity.ts`

Le digest couvre, après résolution du dossier, l'identifiant, le titre, les en-têtes, le FEN initial, les coups, les variations, la source, la plateforme, l'identifiant externe, les champs inconnus, l'analyse, les annotations et la révision d'ajout fixée à 1.
Les empreintes dérivées sont exclues. `updatedAt` est exclu lorsque l'appelant l'omet, parce que le store pose alors l'heure d'insertion.
La comparaison porte sur les lignes réellement lues : `headers_json`, `moves_json`, `game_sources.raw_pgn`, annotations, dossier, plateforme et métadonnées stockées.

### Rejeu après finalisation

L'enregistrement `import.done.<generation>.<digest>` identifie l'opération terminée.
Un rejeu du même digest réussit sans nouvelle écriture, y compris après un renommage ultérieur, et conserve ce renommage.
Un digest différent, alors que les identifiants existent déjà, est `import_conflict`. Le titre, les en-têtes, les coups, les annotations, la source et le dossier sont distingués.

### Import invalide

Les dossiers absents et les identifiants dupliqués sont refusés avant la création du journal et avant les écritures par lots.
Une interruption non prévisible laisse le journal, le préfixe commité et l'admission fermée. La reprise du même digest continue depuis le curseur et ne scelle qu'après contrôle des lignes stockées.
L'abandon de ce journal, sans supprimer les lignes importées ni l'intention, est une tâche du lot 2.

## 3. Tests

Fichier : [`lot1bRegression.test.ts`](../../lot1bRegression.test.ts).
Les cinq familles échouent sur `6b41a237` : [`logs/regressions-on-6b41a237.log`](logs/regressions-on-6b41a237.log), 0/5.

| Famille | Échec sur `6b41a237` |
| --- | --- |
| Sceaux anciens | `mutation_sequence_gap` |
| Admission | rejet `import_pending` absent |
| Reprise des en-têtes | rejet `import_conflict` absent |
| Rejeu terminé | rejet `import_conflict` absent sur le titre différent |
| Dossier invalide | journal présent au curseur 8 |

Après correction : [`logs/lot1b-tests.log`](logs/lot1b-tests.log), 17/17, dont les 11 tests du lot 1.
La fixture vc10 publiée exige désormais un déplacement publié et un refus nul.

Preuves ajoutées :

- frontières : erreur `SQLITE_FULL` pendant l'écriture du sceau, dossier et sceaux inchangés après réouverture ; erreur `SQLITE_FULL` pendant la suppression du journal de finalisation, neuf lignes et curseur 9 conservés, sceau absent, puis reprise et réouverture avec sceau, révision et enregistrement de fin ;
- lignes, digest, révision et sceaux relus après réouverture.

## 4. Non-régression

- Typecheck produit et tests : code 0. [`logs/typecheck.log`](logs/typecheck.log).
- Suite SQLite, passe 1 : 225/225. [`logs/sqlite-pass-1.log`](logs/sqlite-pass-1.log).
- Suite SQLite, passe 2 : 225/225. [`logs/sqlite-pass-2.log`](logs/sqlite-pass-2.log).
- Les 208 tests du lot 0 et les 11 tests du lot 1 restent dans cette suite. Les 6 tests du lot 1B s'y ajoutent.
- Contrôles négatifs du lot 0, deux passes : code 0. [`logs/negative-pass-1.log`](logs/negative-pass-1.log), [`logs/negative-pass-2.log`](logs/negative-pass-2.log).
- Rouges antérieurs inchangés : `authReliability` 25/27, `openingRevisionPlanNote` 3/4, `openingPr02Hardening` 12/13. [`logs/prior-reds.log`](logs/prior-reds.log).

## 5. Risques résiduels

- Les tests Node utilisent l'enveloppe Expo au-dessus de `node:sqlite`. La qualification Expo native n'est pas faite.
- Un journal ouvert après une interruption non prévisible garde l'admission fermée jusqu'à la reprise du même digest. L'abandon n'est pas implémenté.
- Un rejeu identique d'une opération déjà terminée n'écrase pas une mutation légitime ultérieure. L'identité de l'opération terminée est le digest de la demande d'origine, pas l'état courant après cette mutation.
- La révision globale `mutation_revision` reste écrite. La continuité d'une génération se lit sur `mutation_revision.<generation>` une fois cette clé adoptée.

## 6. Tâches obligatoires du lot 2

- Définir et implémenter l'abandon durable d'un journal d'import ouvert.
- L'abandon ne supprime ni les lignes déjà importées, ni l'intention journalisée, pour contourner une erreur.
- L'admission reste fermée tant que la reprise ou l'abandon n'a pas abouti.
- Documenter la reprise d'un journal dont la cause d'interruption n'était pas une précondition prévisible.
- Ne pas affaiblir le contrôle de continuité des sceaux, ni réinitialiser une révision existante.
