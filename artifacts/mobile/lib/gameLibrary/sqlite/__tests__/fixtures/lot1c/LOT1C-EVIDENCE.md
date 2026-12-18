# Lot 1C — Admission du parcours produit

Branche : `cursor/sqlite-lot1-atomicity-7282`.
PR : #236.
SHA de départ : `be11057f375322109998a5af272ab40b15be99ca`.
Commit de reproduction, avant modification produit : `1da73414ea6e61efd2033e8e5a5d5d95f37d2152`.
SHA de la correction : `27589db236595362f1a2c723292d67bec46a7e7b`.
SHA de livraison : HEAD de cette branche après le commit qui ajoute ce rapport. Ce HEAD est reporté dans le corps de la PR.

Les cinq corrections du lot 1B restent en place. Le lot 2 n'est pas commencé.
Aucune fusion, aucune APK, aucun `versionCode`, aucune intervention Pixel.

## 1. Reproduction avant correction

Journal : [`logs/reproduce-before.log`](logs/reproduce-before.log).
Script : [`scripts/lot1c-reproduce.mjs`](../../../../../../scripts/lot1c-reproduce.mjs).

Sur `be11057f`, `GameLibraryStore.addGames()` de deux parties lève `import_pending`.
Le journal reste ouvert au curseur 0/2. Aucune partie n'est importée. La lecture suivante lève aussi `import_pending`.
Le même ajout, appelé par `applyRehearsalEdit()` avec `async () => {}`, réussit et importe les deux parties.
Le point d'entrée produit transmet `capturePresentation()`, dont `published.present()` applique l'admission consommateur. Après création du journal, cette vérification refuse le journal de l'import lui-même.

## 2. Correction

`assertLibraryContinuity()` contrôle l'identité, l'epoch, la génération et le verrou de publication.
Il n'appelle pas `assertImportIdle()`.

`GameLibraryStore.editPublished()` ne passe plus par `capturePresentation()`.
La vérification transmise à `applyRehearsalEdit()` contrôle seulement l'epoch de vue.
Le coordinateur d'import vérifie la continuité avant chaque lot et avant la finalisation.
Le journal enregistre l'epoch, la génération, le verrou et l'identité de départ. Une reprise dont l'un de ces éléments a changé est refusée par `stale_library`, et le journal reste.

L'admission consommateur reste sur le store publié, la projection, la sauvegarde et la restauration.
Un lecteur, un renommage, une mutation concurrente, une sauvegarde et une restauration restent refusés par `import_pending` tant que le journal est ouvert.
Le journal n'est pas supprimé pour contourner le refus. L'admission n'est pas désactivée globalement.
Seul le coordinateur de l'import en cours, pour le même digest et la même continuité, peut poursuivre ou reprendre.

## 3. Preuves après correction

Journal après correction : [`logs/reproduce-after.log`](logs/reproduce-after.log).
`addGames()` de deux parties réussit. Le journal est absent. Les deux parties sont présentes. La lecture réussit.

Tests : [`lot1cRegression.test.ts`](../../lot1cRegression.test.ts).
Échec sur `be11057f` : [`logs/regressions-on-be11057f.log`](logs/regressions-on-be11057f.log), 0/7.
Les imports produit de 2, 9 et 17 parties lèvent `import_pending` sur ce SHA.

Après correction : [`logs/lot1c-tests.log`](logs/lot1c-tests.log), 24/24, dont les 11 tests du lot 1 et les 6 tests du lot 1B.

| Preuve | Résultat |
| --- | --- |
| Import produit de 2, 9 et 17 parties | Journal clos, un sceau, révision 1, lignes relues après réouverture. |
| Coupure avant le premier lot | Curseur 0, aucune ligne importée. Lecteurs, renommage, mutation, sauvegarde et restauration refusés. `restore_intent` absent. Reprise du même digest. |
| Coupure après le premier lot | Curseur 8, huit lignes. Reprise du même digest, neuf lignes, sceaux relus après réouverture. |
| Digest différent | `import_conflict`. Curseur 8 conservé. Reprise du digest d'origine. |
| Identité, epoch, génération | Reprise refusée. Journal et préfixe conservés. |
| Epoch de vue | `stale_library`. Journal conservé. Reprise du même digest. |

## 4. Non-régression

- Typecheck produit et tests : code 0. [`logs/typecheck.log`](logs/typecheck.log).
- Suite SQLite, passe 1 : 232/232. [`logs/sqlite-pass-1.log`](logs/sqlite-pass-1.log).
- Suite SQLite, passe 2 : 232/232. [`logs/sqlite-pass-2.log`](logs/sqlite-pass-2.log).
- Les 225 tests précédents restent dans cette suite. Les 7 tests du lot 1C s'y ajoutent.
- Contrôles négatifs du lot 0, deux passes : code 0. [`logs/negative-pass-1.log`](logs/negative-pass-1.log), [`logs/negative-pass-2.log`](logs/negative-pass-2.log).
- Rouges antérieurs inchangés : `authReliability` 25/27, `openingRevisionPlanNote` 3/4, `openingPr02Hardening` 12/13. [`logs/prior-reds.log`](logs/prior-reds.log).

## 5. Limites

- La reprise produit après interruption utilise le store déjà ouvert. L'ouverture d'un nouveau store consommateur reste refusée tant que le journal est ouvert.
- L'abandon d'un journal ouvert reste une tâche du lot 2.
- Les tests Node utilisent l'enveloppe Expo au-dessus de `node:sqlite`.
