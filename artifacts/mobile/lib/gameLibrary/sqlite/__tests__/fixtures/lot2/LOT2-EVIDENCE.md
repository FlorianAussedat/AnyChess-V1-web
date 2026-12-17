# Lot 2 — Continuité de session, reprise et abandon

Branche : `cursor/sqlite-lot1-atomicity-7282`.
PR : #236.
SHA de départ : `dda8c94b796d83d63235ca5504857c2f639d3ee7`.
Commit de reproduction du store conservé, avant modification produit : `71363c72edb76acd4e14744068f198e666381154`.
SHA de la correction : `bea2a17f4b3ba73169acfffab8d8e83c3022dc4b`.
SHA de livraison : HEAD de cette branche après le commit qui ajoute ce rapport. Ce HEAD est reporté dans le corps de la PR.

Aucune fusion, aucune APK, aucun `versionCode`, aucune activation SQLite, aucune intervention Pixel.

## 1. Précondition : store conservé après restauration

Journal : [`logs/stale-store-before.log`](logs/stale-store-before.log).
Script : [`scripts/lot2-stale-store-reproduce.mjs`](../../../../../../scripts/lot2-stale-store-reproduce.mjs).

Sur `dda8c94`, la restauration publie la génération 2. Le `GameLibraryStore` ouvert avant la restauration refuse le renommage parce que son handle est expiré. Le même store déplace `g1` vers `root` et crée `Stale-Folder` dans la génération 2.
`applyRehearsalEdit()` échantillonnait la route courante au début de l'appel. La continuité n'était pas liée à la session d'ouverture.

Après correction : [`logs/stale-store-after.log`](logs/stale-store-after.log).
Le déplacement et la création de dossier lèvent `stale_library`. `g1` reste dans `child`. `Stale-Folder` est absent. Un store ouvert après la restauration peut encore créer un dossier.

Le store capture la continuité à l'ouverture. Chaque mutation compare la route live à cette session. Un changement d'epoch, sans restauration, est aussi refusé, et `g1` reste dans `child`.

## 2. Reprise après redémarrage

Une interruption non prévisible, ici une coupure après le premier lot, laisse le journal, le préfixe importé et l'admission fermée.
Après réouverture de la base, `GameLibraryStore.forWorkspaceRehearsal()` lève `import_pending`.
`GameLibraryStore.forImportResume()` n'ouvre pas l'admission consommateur. Ses lectures lèvent `consumer_suspended`.
Un digest différent lève `import_conflict` et le curseur reste 8.
Le même digest reprend depuis le curseur, finalise l'import, puis un store consommateur peut lire `boot-8`.

La reprise exige de nouveau les parties du même digest. Le journal conserve les identifiants et la continuité, pas le contenu des parties non encore écrites.

## 3. Abandon durable

`abandonInterruptedImport()` exige le digest du journal ouvert et la même continuité.
Dans une transaction, il écrit `import.abandoned.<generation>.<digest>` avec l'intention complète, puis retire la clé du journal ouvert.
Les lignes déjà importées restent. Aucun sceau d'import n'est écrit. La révision n'est pas réinitialisée.
Un digest différent lève `import_conflict` et le journal reste.
Si la transaction échoue avant le retrait du journal, le journal et l'admission fermée restent, et la clé d'abandon est absente.
Après un abandon commité, l'admission se rouvre. Le préfixe de 8 parties reste lisible. Un nouvel ajout du même digest lève `import_conflict`, parce que le préfixe n'est pas effacé pour contourner l'interruption.

## 4. Preuves

Tests : [`lot2Regression.test.ts`](../../lot2Regression.test.ts), [`logs/lot2-tests.log`](logs/lot2-tests.log), 5/5.

| Preuve | Résultat |
| --- | --- |
| Store conservé après restauration | `stale_library`. Génération 2 inchangée par ce store. |
| Epoch de workspace modifié | `stale_library`. `g1` reste dans `child`. |
| Redémarrage, même digest | Curseur 8, puis 9 parties après reprise. Journal clos. |
| Redémarrage, digest différent | `import_conflict`. Curseur 8 conservé. |
| Abandon | Préfixe 8 conservé. Intention conservée. Admission rouverte. |
| Abandon interrompu | Journal 8/9. Admission fermée. |

## 5. Non-régression

- Typecheck : code 0. [`logs/typecheck.log`](logs/typecheck.log).
- Suite SQLite, passe 1 : 237/237. [`logs/sqlite-pass-1.log`](logs/sqlite-pass-1.log).
- Suite SQLite, passe 2 : 237/237. [`logs/sqlite-pass-2.log`](logs/sqlite-pass-2.log).
- Les 232 tests précédents restent dans cette suite.
- Contrôles négatifs du lot 0, deux passes : code 0. [`logs/negative-pass-1.log`](logs/negative-pass-1.log), [`logs/negative-pass-2.log`](logs/negative-pass-2.log).
- Rouges antérieurs inchangés : `authReliability` 25/27, `openingRevisionPlanNote` 3/4, `openingPr02Hardening` 12/13. [`logs/prior-reds.log`](logs/prior-reds.log).

## 6. Limites

- Le boot produit reste bloqué tant que le journal est ouvert. La reprise passe par `forImportResume()`, pas par l'ouverture consommatrice.
- La qualification Expo native reste hors de ce lot.
- Les tests Node utilisent l'enveloppe Expo au-dessus de `node:sqlite`.
