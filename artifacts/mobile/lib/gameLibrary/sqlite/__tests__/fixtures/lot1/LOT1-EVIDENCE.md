# Lot 1 — Atomicité des mutations

Branche : `cursor/sqlite-lot1-atomicity-7282`.
Base : PR #235, SHA `c219d2971683f373ca16f7535417f8043eb84f5d`.
Commit de reproduction, avant toute modification produit : `b16a6bc9f4fe1ad6327f398b3978b7e860ebf9a7`.
SHA de la correction : `04aa27949c04f28dae867c0991c31cc8c9b772cb`.
SHA de livraison : HEAD de cette branche après le commit qui inscrit le SHA de correction. Ce HEAD est reporté dans le corps de la PR.

Périmètre : atomicité des mutations. Le lot 2, reprise et abandon, n'est pas commencé.
Aucune fusion, aucune APK, aucun `versionCode`, aucune activation SQLite, aucune intervention Pixel, aucune CI Android.

## 1. Reproductions avant correction

Journal : [`logs/reproduce-before.log`](logs/reproduce-before.log). Script : [`scripts/lot1-reproduce-atomicity.mjs`](../../../../../../scripts/lot1-reproduce-atomicity.mjs).

| Défaut | Observation sur le code du lot 0 |
| --- | --- |
| INT-01 | Coupure `cut_seal_before_commit` après le déplacement de `g1` vers `root`. Le dossier live passe de `child` à `root`, le nombre de sceaux reste 0, `publishedLibraryText` échoue avec `projection_mismatch`. |
| INT-02 | Coupure `cut_import_after_first_game`. `lot1-a` est présent, `lot1-b` est absent, sceaux 0. Le préfixe est durable sans marqueur. |
| INT-03 | Marqueurs 1 et 3 présents, marqueur 2 retiré. Le sceau suivant écrase `lot1-marker-3`. |
| INT-04 | Avant mutation, la projection scellée conserve `folders.child.extension = { keep: "child" }`. Après un déplacement, la source devient `live` et l'extension disparaît. L'extra de partie `g0` reste `{ future: [1, 2] }`. |
| Effet KV | Le déplacement n'écrit pas le KV : `kvWritesDuringMove = 0`. |

Le renommage était déjà atomique dans le repository : titre, date, révision et `sealTitle` dans la même transaction. Ce chemin est conservé.

## 2. Corrections

### Sceau et révision — `publishedArchive.ts`

`sealMutation` n'utilise plus `COUNT(*) + 1` ni un UPSERT du sceau.
La séquence de la génération doit être continue `1..n`. La révision de génération `mutation_revision.<generation>` doit égaler `n`.
Le sceau suivant est inséré sans remplacement. Un trou lève `mutation_sequence_gap`. Un sceau déjà présent lève `mutation_seal_exists`.
La clé globale `mutation_revision` reste écrite pour les lectures existantes. Elle n'est plus la preuve de continuité d'une autre génération : une restauration publie une génération neuve sans sceau, alors que la révision globale de la génération précédente peut rester.

### Transaction unique — `rehearsalEdits.ts`

Déplacement, annotation, création, renommage et suppression de dossier, suppression de partie, dossier non classé et ajout d'une partie s'exécutent dans une transaction du même handle que `sealMutation`.
`assertCurrent` reste hors de cette transaction. Le store publié est ouvert sur le handle scoped `tx`. `libraryAccess.run` reste sur ce handle, sans réentrer dans la file Expo.
Une action inconnue est refusée avant toute écriture. Un dossier non classé déjà présent ne crée pas de sceau.
Le contrôle d'epoch et de génération est relu dans la transaction.

### Import multiple

Un ajout de plus d'une partie écrit le journal `import.journal.<generation>` avec l'opération et le digest du lot.
Chaque lot de 8 parties committe les lignes et le curseur ensemble. Une reprise du même digest saute les parties déjà présentes et identiques. Un digest différent est refusé par `import_conflict` sans suppression.
Le sceau n'est écrit que lorsque le curseur atteint le total. Le journal est alors retiré. Les lignes importées restent.
Tant que le journal est ouvert, `publishedLibraryText` refuse avec `import_pending`.

### Extensions historiques — `liveLibraryProjection.ts`

Après un sceau de mutation, les champs de dossier absents du SQL, dont `extension`, sont repris de l'archive scellée. Les champs SQL restent l'autorité pour le nom, le parent et les dates.
La continuité des sceaux est contrôlée avant le choix entre archive scellée et projection live.

## 3. Tests de régression

Fichier : [`lot1Atomicity.test.ts`](../../lot1Atomicity.test.ts). Journal : [`logs/lot1-tests.log`](logs/lot1-tests.log). 11/11.

| Preuve | Test |
| --- | --- |
| Coupure avant commit | Ancien dossier, sceaux inchangés, projection scellée lisible. |
| Commit puis réouverture | Nouveau dossier, un sceau, révision 1, extension de dossier et extra de partie conservés, aucune écriture KV. |
| Trou de séquence | `mutation_sequence_gap`, marqueur 3 inchangé, dossier de `g3` inchangé. |
| Import interrompu | Préfixe de 8, journal curseur 8, projection `import_pending`. Digest différent refusé. Reprise sans doublon. Rejeu idempotent sans second sceau. |
| Erreur disque | `SQLITE_FULL` pendant le déplacement. Rollback du dossier et du sceau. |
| Lecture concurrente | Une lecture unique voit l'ancien couple dossier/sceau ou le nouveau couple, jamais un dossier nouveau sans sceau. |
| Renommage | Coupure avant commit : ancien titre, pas de sceau de titre. Après commit : titre et `sealTitle`. |
| Matrice structurelle | Annotation, dossiers, suppression de dossier avec et sans contenu, suppression de partie. Coupure avant commit pour annotation, création et suppression. Action inconnue refusée. |
| Fixtures | vc10 publiée : déplacement publié, lignes conservées. vc10 scellée et vc11 : reprise, puis déplacement durable après réouverture. |

Le journal de l'oracle antérieur après correction est [`logs/reproduce-after-old-oracle.log`](logs/reproduce-after-old-oracle.log). Il s'arrête sur `mutation_sequence_gap` : le marqueur 3 n'est plus écrasé.

## 4. Non-régression

- Typecheck produit et tests : code 0. [`logs/typecheck.log`](logs/typecheck.log).
- Suite SQLite, passe 1 : 219/219. [`logs/sqlite-pass-1.log`](logs/sqlite-pass-1.log).
- Suite SQLite, passe 2 : 219/219. [`logs/sqlite-pass-2.log`](logs/sqlite-pass-2.log).
- Les 208 tests du lot 0 restent dans cette suite. Les 11 tests du lot 1 s'y ajoutent. Aucune assertion existante n'a été affaiblie.
- Contrôles négatifs du lot 0, deux passes : code 0. [`logs/negative-pass-1.log`](logs/negative-pass-1.log), [`logs/negative-pass-2.log`](logs/negative-pass-2.log).
- Rouges antérieurs inchangés : `authReliability` 25/27, `openingRevisionPlanNote` 3/4, `openingPr02Hardening` 12/13. [`logs/prior-reds.log`](logs/prior-reds.log).

## 5. Limites

- La qualification Expo native n'est pas faite. Les tests Node utilisent l'enveloppe Expo au-dessus de `node:sqlite`.
- Un import interrompu laisse un préfixe journalisé. La projection publiée refuse la lecture jusqu'à la reprise. Aucune ligne n'est supprimée pour débloquer.
- Le renommage ne produit pas de sceau de mutation. Il reste prouvé par `sealTitle`.
- Les mutations structurelles de rehearsal n'écrivent pas de document KV. La barrière `storage_barrier` est une métadonnée SQL posée avant l'exclusion et retirée dans `finally`.
- Le lot 2 n'est pas commencé. La machine d'états de reprise et d'abandon n'a pas été modifiée.
