# Lot 0 — levée des réserves du deuxième contre-audit

Branche : `cursor/sqlite-lot0-test-reliability-7282`.
HEAD de reprise : `0aa8ee030ff1bfdee411c87e41a2a6af84e40e4e`.
SHA de la correction des tests : `942eed0d4c3e37fc030fbb3fe44a2ed34884ecb9`.
SHA final de livraison : HEAD de la PR #235 après le commit qui inscrit ce SHA. Ce HEAD est reporté dans le corps de la PR.
Passe 0A acceptée sur revue de code dans le périmètre Node. Elle n'a pas été refaite.

Aucun fichier produit n'a été modifié. Aucun défaut produit n'a été découvert par ces contrôles.
Les lots 1 et 2 ne sont pas commencés. Aucune fusion, aucune APK, aucun `versionCode`, aucune intervention Pixel.

## 1. Progression durable

Réserve : l'assertion acceptait un curseur non entier, une relecture en retrait du dernier commit, et un journal final encore `copying`. Le boot renseignait l'identifiant d'opération et la génération sans les relire.

Correction :

- `durableCursor` et `requireIntegerCursor` refusent un curseur non entier.
- La relecture doit être supérieure ou égale au dernier commit observé.
- `expectedPhase` exige l'état final du journal, ici `published`.
- Les commits et la relecture viennent de `observeJournal`, qui relit `operation_id`, `progress_cursor`, `state` et `active_generation`.
- Le boot observe le journal sur une seconde connexion `NodeOpeningsSqlDatabase` pendant la reprise, puis relit l'état final.

Contre-exemples ajoutés dans [`lot0NegativeControls.test.ts`](../lot0NegativeControls.test.ts) :

- curseur `700.5` : `not_integer`
- relecture `600` après un commit `800` : `field=progress_cursor reread=600 last_commit=800`
- relecture `copying` : `field=journal_state reread=copying expected=published`

Parcours positifs :

- [`lot0RevisionFixtures.test.ts`](../lot0RevisionFixtures.test.ts) `vc11 fixture resumes G7 to G8 from durable cursor 500`
- [`rehearsalSessionRestoreBoot.test.ts`](../rehearsalSessionRestoreBoot.test.ts) `product boot resumes a mid-copy restore left at cursor 500`

## 2. Intégrité métier

Réserve : le réattachement comparait le digest à lui-même. La réouverture froide comparait un digest calculé après restauration.

Correction :

- La référence est le digest canonique de la sauvegarde cible, établi avant la reprise. Sur la fixture, le texte récupéré depuis `restore_intent` est aussi comparé à `targetDigest` du manifeste.
- Après restauration, le digest canonique des lignes SQLite et celui de la sauvegarde vivante doivent égaler cette référence.
- [`lot0-cold-reopen.ts`](../../../../../scripts/lot0-cold-reopen.ts) recalcule le même digest canonique dans un second processus et le compare à la référence d'avant restauration.
- Le score de la fixture est capturé avant la reprise. Le second processus compare ce même digest de score.

Parcours :

- [`lot0RevisionFixtures.test.ts`](../lot0RevisionFixtures.test.ts) fixtures vc10 scellée et vc11
- [`publishedPersonalBackupRestoreRecovery.test.ts`](../publishedPersonalBackupRestoreRecovery.test.ts) `published restore entry point restores a mutated real .anychess file`

## 3. Contrôles négatifs

Chaque faute est injectée après le parcours réel, puis observée avec les mêmes fonctions que le parcours positif. Le contrôle exige l'`AssertionError` de cette assertion.

| Contrôle | Faute | Observation | Cause |
| --- | --- | --- | --- |
| rename | titre persisté remplacé par `Lot0-Drift-Title` après reprise | `observeGameTitle` | `field=display_name` |
| score | `kind` du payload persisté modifié, compteur inchangé | `snapshotScoreForBackup` puis `assertScoreEvents` | `field=score_digest` |
| réattachement | session effacée après réattachement réussi | `observeReattachment` puis `assertReattachedSession` | `field=session_port` |
| progression | faute précommit sur la reprise vc11 | `observeJournal` puis `assertDurableProgress` | `field=after_commit` |

Le script [`lot0-negative-controls.mjs`](../../../../../scripts/lot0-negative-controls.mjs) a été exécuté deux fois, code 0. Une erreur SQL étrangère fait toujours échouer le contrôle.

Journaux : [`negative-controls-reserves.log`](logs/negative-controls-reserves.log), [`negative-controls-reserves-2.log`](logs/negative-controls-reserves-2.log).

## 4. Diagnostics

`countPortlessReads` compte désormais les lectures sous-jacentes aussi pendant le rejet.

- vingt demandes réussies partagent une lecture
- une lecture rejetée compte `readsPerReject >= 1`
- vingt rejets concurrents ajoutent exactement `readsPerReject` lectures, donc moins de vingt
- `inFlight` est faux après le rejet
- la lecture suivante effectue une nouvelle lecture sous-jacente et réussit : `pending=true`, `phase=copying`, `cursor=500`

Test : [`rehearsalSessionRestoreBoot.test.ts`](../rehearsalSessionRestoreBoot.test.ts) `product boot resumes a mid-copy restore left at cursor 500`.

## Résultats

Node `v22.24.0`.

- [`typecheck-reserves.log`](logs/typecheck-reserves.log) : code 0
- [`sqlite-pass-1-reserves.log`](logs/sqlite-pass-1-reserves.log) : 208/208
- [`sqlite-pass-2-reserves.log`](logs/sqlite-pass-2-reserves.log) : 208/208

Les rouges antérieurs restent rouges :

- [`authReliability-reserves.log`](logs/authReliability-reserves.log) : 25/27, `false !== true`, `signed_out`
- [`openingRevisionPlanNote-reserves.log`](logs/openingRevisionPlanNote-reserves.log) : 3/4, `/strategyDescIntelligent/`
- [`openingPr02Hardening-reserves.log`](logs/openingPr02Hardening-reserves.log) : 12/13, `0 !== 2`

CI indépendante : les workflows du dépôt sont `rehearsal-android-emulator.yml` et `preview-apk.yml`, tous deux `workflow_dispatch`. Ils n'ont pas été déclenchés. Aucun contrôle GitHub non Android n'existe pour cette branche.

## Limites

- Le chemin natif Expo SQLite, Hermes, SAF et le Pixel ne sont pas exercés.
- Le boot Node injecte encore `openDb` et `reopen`.
- Le store historique lève encore `read_failed` sur ce shim Node.
- Point de contrôle A : arrêt pour validation. Les lots 1 et 2 restent fermés.
