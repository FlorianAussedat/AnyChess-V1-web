# Lot 2 — abandon d'import et récupération au démarrage

Branche : `cursor/sqlite-lot1-atomicity-7282`.
PR : #236.
SHA de départ : `d7503494aad0a528052f5e72ce98e8696af41dd1`.
Commit de reproduction, avant modification produit : `c0830de5cf9ee0f3012f72f6fd40b0b614fd857c`.
SHA de la correction : `a163230667c56bf27233cff43a210a1b6f6b726f`.
SHA de livraison : HEAD de cette branche après le commit qui ajoute ce rapport. Ce HEAD est reporté dans le corps de la PR.

Les corrections du lot 2C restent en place. La demande porte sur l'abandon d'un import de parties.
Aucune fusion, aucune APK, aucune activation SQLite.

## 1. Reproduction avant correction

Journal : [`logs/reproduce-before.log`](logs/reproduce-before.log).
Script : [`scripts/lot2d-reproduce.mjs`](../../../../../../scripts/lot2d-reproduce.mjs).

Sur `d7503494` :

- `addGames()` est coupé à 8/9. L'abandon conserve les huit parties en SQL. Aucun sceau de mutation n'est écrit.
- `workspaceBackup()` lève `count_mismatch`. La projection sans sceau relit l'archive scellée, et `verifyRows` refuse les huit lignes conservées.
- Au redémarrage, le boot s'arrête sur l'import interrompu et le port de session reste disponible. L'écran de récupération ne appelle ni `resumeInterruptedImport()` ni `abandonInterruptedImport()`.

## 2. Corrections

`liveLibraryProjection.ts` exporte le SQL vivant, sans sceau de mutation, seulement lorsque chaque identifiant en plus de l'archive est nommé par une intention `import.abandoned.<generation>.<digest>` de cette génération. Les identifiants non encore importés restent absents. Une ligne supplémentaire sans intention abandonnée continue de lever `count_mismatch`.

L'abandon d'import n'écrit toujours pas de sceau `mutation.<generation>.*`. Les assertions existantes sur ce point restent valides.

`PersonalBackupRecoveryScreen` lit le journal ouvert sur le port conservé après l'échec de boot. Les commandes `resumeInterruptedImport()` et `abandonInterruptedImport()` sont proposées, puis le démarrage est relancé.

## 3. Preuves après correction

Journal : [`logs/reproduce-after.log`](logs/reproduce-after.log).
L'oracle antérieur sort en code 1.

| Preuve | Résultat |
| --- | --- |
| Abandon à 8/9 | Huit parties SQL conservées. Zéro sceau de mutation. |
| Sauvegarde immédiate | `keep-0` à `keep-7` présents. `keep-8` absent. |
| Restauration de cette sauvegarde | Génération 2. Les huit parties sont relues. |
| Démarrage après import coupé | Boot bloqué. Port conservé. Journal 8/9 lisible. |
| Reprise depuis ce port | Boot `ready`. `resume-8` présent. |
| Abandon depuis ce port | Boot `ready`. Huit parties conservées. Sauvegarde des huit parties. |
| Écran de récupération | `resumeInterruptedImport` et `abandonInterruptedImport` sont appelés. |

Tests : [`lot2dRegression.test.ts`](../../lot2dRegression.test.ts), [`logs/lot2d-tests.log`](logs/lot2d-tests.log), 3/3.

## 4. Non-régression

- Typecheck : code 0. [`logs/typecheck.log`](logs/typecheck.log).
- Suite SQLite, passe 1 : 246/246. [`logs/sqlite-pass-1.log`](logs/sqlite-pass-1.log).
- Suite SQLite, passe 2 : 246/246. [`logs/sqlite-pass-2.log`](logs/sqlite-pass-2.log).
- Les 243 tests précédents restent dans cette suite.
- Contrôles négatifs du lot 0, deux passes : code 0. [`logs/negative-pass-1.log`](logs/negative-pass-1.log), [`logs/negative-pass-2.log`](logs/negative-pass-2.log).
- Rouges antérieurs inchangés : `authReliability` 25/27, `openingRevisionPlanNote` 3/4, `openingPr02Hardening` 12/13. [`logs/prior-reds.log`](logs/prior-reds.log).

## 5. Limites

- La qualification Android n'est pas faite. L'écran de récupération est vérifié par le source et par le parcours de commandes au démarrage, pas sur l'appareil.
- Les tests Node utilisent l'enveloppe Expo au-dessus de `node:sqlite`.
- La session native reste au lot 3.
