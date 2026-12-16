# RCA Pixel vc10 — restauration `projection_mismatch`

Retour Pixel vc10, SHA embarqué `6e587308e503809bc928bcff43bd73cf51256fbf`.

| Observation | Valeur |
| --- | --- |
| Export Drive | OK, 77,5 Ko |
| i18n | OK |
| Restauration | `[restore_apply/unknown] projection_mismatch` |
| Résumé Sauvegardes | 3 dossiers, 0 lignes, 1001 parties |
| Aperçu restauration | 1 dossier, 2 lignes, 1001 parties |
| Console après échec | barrière `error`, restore pending, verrou process aucun, backend / génération / parties / dossiers / intégrité / handle / identité natif+JS indisponibles |
| Phrase UI | « Tes données précédentes ont été conservées ou restaurées. » |

Aucune APK nouvelle. Aucune fusion, aucune activation SQLite, aucun wipe. Le contrôle de projection n’est pas contourné.

Reproduction Node : bibliothèque publiée de 1001 parties, vrai fichier `ANYCHESS1`, mutation structurelle, puis le chemin `restorePersonalBackup` de Mes sauvegardes. Tests : `artifacts/mobile/lib/gameLibrary/sqlite/__tests__/publishedPersonalBackupRestoreProjection.test.ts`.

## 1. Cause exacte

L’export et la restauration ne reconstruisent pas la même projection.

Après une mutation structurelle (`moveGame`, création de dossier, etc.), `mutation_revision` est posé. `workspaceBackup` / `current()` exportent alors `exportLiveLibrary()` : les lignes SQL vivantes. C’est pour cela que l’export Drive a réussi.

La restauration appelle `confirmSafety` dans `runMigration` **avant** toute copie vers la génération cible. `confirmSafety` reconstruit la bibliothèque vivante avec `publishedDocument()`. Cette fonction :

1. relit l’archive de migration scellée, immuable ;
2. applique seulement les sceaux de titre (`title.<generation>.<id>`) ;
3. appelle `verifyRows`, qui compare chaque colonne SQL à cette projection d’archive.

Un déplacement ne crée pas de sceau de titre. L’archive garde l’ancien `folderId`. La ligne SQL a déjà le nouveau dossier. `verifyRows` compare `folder_id`, `revision` et `updated_at` avec `Object.is`. Le premier écart lève `projection_mismatch`.

`safeFailure` conserve `projection_mismatch`. `backupFailure.ts` ne mappe pas ce code. L’écran passe la phase `restore_apply`, donc l’UI affiche `[restore_apply/unknown] projection_mismatch`.

Le jet se produit dans `runMigration` → `confirmSafety` → `publishedDocument` → `verifyRows`. Ce n’est pas un fichier `.anychess` corrompu : le décodage du même fichier réussit, et le digest du document bibliothèque après décodage est celui de l’export.

Un renommage seul ne produit pas cet échec. Le sceau de titre met à jour `display_name`, `updated_at` et `revision` dans la projection vérifiée. Sur 1001 parties, export puis renommage puis restauration du fichier exporté : la génération 2 est publiée, le drift disparaît, le digest bibliothèque redevient celui de l’export, `restore_intent` est vidé, intégrité ok.

Un dossier ajouté après publication fait échouer `publishedDocument` en `count_mismatch` (`game_folders` : 3 lignes SQL contre 2 dossiers scellés). Le Pixel a affiché `projection_mismatch`, donc le nombre de dossiers vivants égalait encore l’archive. L’écart de dossiers entre les deux écrans n’est pas la cause du jet.

## 2. Champs et entité qui divergent

Cas reproduit : 1001 parties, `g1` déplacé de `child` vers `root`, puis export.

| Entité | Champ | Archive scellée | SQL vivant | Export live |
| --- | --- | --- | --- | --- |
| partie `g1` | `folderId` / `folder_id` | `child` | `root` | `root` |
| partie `g1` | `revision` | `1` | `2` | `2` |
| partie `g1` | `updatedAt` / `updated_at` | `1700000000000` (import) | horodatage du déplacement | même horodatage que SQL |

Les autres parties, les dossiers, les coups et les empreintes de contenu de `g1` restent identiques. Une seule partie suffit à faire échouer la vérification.

`publishedDocument` lève `projection_mismatch` dès ce déplacement, avant tout essai de restauration.

## 3. Projections comparées

| Moment | Ce qui est lu | Résultat après déplacement de `g1` |
| --- | --- | --- |
| Avant export | SQL vivant + `exportLiveLibrary` | `g1.folderId = root`, révision 2, 1001 parties. Digest SQL distinct de l’état d’origine. |
| Fichier exporté | `ANYCHESS1` | Décodage OK. Le document bibliothèque contient `g1` dans `root`. Digest décodé = digest exporté. |
| Après décodage, avant apply | aperçu | 1001 parties. L’inventaire d’aperçu ne compte pas les dossiers de bibliothèque. |
| Apply SQLite | `confirmSafety` | `publishedDocument` compare SQL à l’archive (`g1` encore `child`). Jet `projection_mismatch`. Aucune ligne dans la génération 2. Curseur 0, phase `sealed`. |
| Après l’échec | génération active 1 | Digest SQL identique à celui d’avant la tentative. Le renommage post-export (`g0` = `Pixel-Drift`) est toujours là. La restauration n’a pas été appliquée. |
| Rollback | aucun | Aucune procédure de rollback n’a tourné. Les données sont restées parce que la copie n’a pas commencé. Ce n’est pas une preuve de rollback. |

Contrôle sans mutation structurelle, même protocole (export, renommage, restauration du fichier) : le digest bibliothèque après restauration égale le digest de l’export, et `g0` reprend `Synth 0`.

## 4. Les deux écrans ne comptent pas les mêmes catégories

Le résumé Sauvegardes, quand l’admission publiée suspend la lecture des documents, prend `libraryCounts()` :

- dossiers = dossiers de la **bibliothèque de parties**
- lignes = **0**, forcé
- parties = parties de la bibliothèque

L’aperçu de restauration lit `envelope.inventory`, construit par `buildBackupInventory` :

- dossiers = dossiers de **répertoire d’ouvertures**
- lignes = lignes d’entraînement dérivées des PGN d’ouverture
- parties = parties du document bibliothèque

Sur le labo 1001 avec deux PGN d’ouverture dans un dossier de répertoire : résumé 2 dossiers / 0 lignes / 1001 parties ; aperçu 1 dossier / 2 lignes / 1001 parties. Le Pixel a montré 3 / 0 / 1001 contre 1 / 2 / 1001. Les 1001 parties concordent. Les dossiers et les lignes ne désignent pas les mêmes objets. Cet écart d’affichage n’explique pas `projection_mismatch`. Il montre seulement que les deux compteurs ne peuvent pas servir de preuve de contenu identique.

## 5. `restore_pending`, handle, barrière, redémarrage

`restorePersonalBackup` fait, dans l’ordre : copie de sûreté, `prepareWorkspaceRestore`, `clearProductRehearsalSession()`, `resumeWorkspaceRestore`.

`prepareWorkspaceRestore` écrit `restore_intent` avant l’apply. `resumeWorkspaceRestore` n’efface ce marqueur qu’après publication, vérification, fermeture, réouverture et relecture. L’échec de `confirmSafety` arrive avant cette fin. Le marqueur reste.

Conséquences mesurées après l’échec, puis après `reopen()` :

- `workspaceRestoreStatus` : pending, source 1, cible 2, curseur 0, phase `sealed`
- `restore_lock` absent : le verrou process est aucun
- barrière durable réelle : `recoverable` / `workspace_restore`, parce que `restore_intent` est vivant
- `libraryRoute` refuse la route tant que l’intention existe, donc `verifyIndependentlyAfterReopen` renvoie backend et génération `null`, `restorePending` vrai, `integrityOk` faux
- le handle SQLite du labo reste utilisable (`handleExpired` faux). L’échec n’est pas `sqlite_handle_expired`
- `resumeWorkspaceRestore` relancé lève encore `projection_mismatch` et laisse l’intention en place
- un redémarrage complet rouvre le même fichier. L’intention est durable. Le pending, la barrière et le digest inchangé survivent. Le redémarrage ne lève pas la barrière et ne reprend pas la restauration

La réouverture SQLite du chemin succès (`db.close()` puis `reopen()`) n’est pas atteinte. Le handle n’a pas été fermé par cet échec. La console ne peut pourtant pas le montrer : voir §6.

Ne pas vider `restore_intent` sans une reprise vérifiée. Ne pas reset.

## 6. Identité console masquée alors que le stockage est bloqué

Après l’échec, la session produit est déjà effacée. Au retour sur la console, le montage appelle `ensureProductRehearsalSession()` puis seulement `refresh()`.

`ensureProductRehearsalSession` passe par `libraryRoute`, qui lève `restore_pending`. Le `catch` du montage pose :

- `identity: null`
- barrière `error`
- `restorePending`, handle, génération, backend, intégrité à `null`
- message = `restore_pending`

`refresh()` lit l’identité **après** un attach réussi. `readRehearsalBuildIdentity()` ne dépend pas de SQLite. Le catch ne l’appelle pas. La ligne SHA peut encore afficher `extra.gitSha` (`6e587308…`). Les lignes versionCode natif, SHA natif, SHA JS, bundle et cohérence passent à indisponible. La barrière affichée `error` n’est pas la barrière durable `recoverable`. Le handle affiché `—` n’est pas une preuve de handle périmé : le labo garde un handle vivant.

L’identité doit rester lisible quand le stockage est bloqué. Ce correctif n’est pas dans vc10. Il n’est pas livré ici : pas de nouvelle compilation.

## 7. La phrase de rollback n’est pas une preuve

`backup.restoreFailed` dit que les données précédentes ont été conservées **ou** restaurées. Le `catch` de restauration affiche cette phrase pour toute erreur d’apply, y compris `projection_mismatch`.

Dans la reproduction, les données précédentes sont encore là : digest SQL inchangé, drift de renommage toujours présent, génération 2 vide. Aucun rollback n’a été exécuté, et la console ne peut pas confirmer génération, compteurs, intégrité ni handle. Une conservation par non-application n’est pas un rollback démontré. La phrase ne doit pas être lue comme une preuve d’intégrité.

## 8. Ce que la correction devra faire, sans contourner le contrôle

La restauration d’une bibliothèque déjà mutée doit vérifier la projection vivante, celle que l’export a déjà écrite, avec les mêmes contrôles de lignes, de comptes et de digest. `publishedDocument` reste la preuve de l’archive de migration tant que la génération n’a pas été mutée structurellement. Après mutation, `confirmSafety` ne peut pas exiger que le SQL vivant soit encore égal à l’archive pré-mutation.

Le digest de sûreté est le SHA du texte exporté. Après mutation, ce texte est la projection live, pas `publishedDocument`. Comparer le digest de `publishedDocument` à ce SHA échouerait aussi, une fois la projection rendue vérifiable.

Hors cause Pixel : dans le labo Node, un restore sans mutation structurelle publie bien la génération 2 et rétablit le digest, puis `restorePersonalBackup` rappelle `ensureProductRehearsalSession()` sans le port de test. Ce rappel ouvre le singleton mémoire Node, qui refuse `WHERE key='fixture.02c'`. Le Pixel utilise expo-sqlite. L’échec Pixel s’arrête avant ce rappel.

## Tests

Commande :

```bash
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test lib/gameLibrary/sqlite/__tests__/publishedPersonalBackupRestoreProjection.test.ts
```

7 tests, tous passés sur cette branche. Typecheck mobile passé. Les tests de round-trip sauvegarde, `backupFailure` et transfert vc10 sont restés verts.

Ils couvrent : catégories d’inventaire, écart de projection après déplacement, échec de restauration 1001 sur le vrai `.anychess`, digest avant/après, absence de génération 2, `restore_pending` après reopen, reprise qui échoue encore, contrôle renommage seul avec digest restauré, `count_mismatch` distinct, masquage console, phrase de rollback non prouvée.

Pas de Maestro. Pas d’APK.
