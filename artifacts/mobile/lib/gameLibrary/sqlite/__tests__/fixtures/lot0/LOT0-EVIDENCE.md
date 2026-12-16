# Lot 0 — fiabilisation des tests

Branche de consolidation : `cursor/sqlite-lot0-test-reliability-7282`.
Base auditée : PR #234 `b54566b69f0160d0c59d9df5a8a01b0a1a347427`.
Les lots 1 et 2 ne sont pas commencés. Aucune APK, aucune compilation Android, aucune fusion, aucune activation SQLite.

## HEAD relevés avant modification, puis revérifiés après `git fetch`

| Référence | SHA |
| --- | --- |
| PR #230 `cursor/library-migration-02c-252d` | `56b9468415eaa63cbe279e46bc022509318a8f27` |
| PR #231 `cursor/storage-lab-android-ea59` | `6c9b7dce7760bebacc22d73d4642836ec6c31bb1` |
| PR #233 `cursor/library-product-02c-252d` | `83d2ce1de7d1c2de97342f50b0ab9456bd4dcb18` |
| PR #234 `cursor/rehearsal-session-recovery-trace-7282` | `b54566b69f0160d0c59d9df5a8a01b0a1a347427` |
| vc10 | `6e587308e503809bc928bcff43bd73cf51256fbf` |
| vc11 | `c954aa3a604db928238ed7bb62fb4c6f061c5115` |
| `origin/major-update/0.0.8` | `9ee178cb2eef3069c3692650988bf7215ace9035` |
| `origin/main` | `9ce652c06fbcf8b5a3e5abf4c3b7068540330c6e` |

Ces SHA correspondent à la section 1 de l'audit.

## Correspondance avec les anomalies

| Anomalie | Correction lot 0 |
| --- | --- |
| TEST-01 | Le parcours produit exige `report.ok`, `workspaceRestore.verified`, un port de session et un store utilisable. Le fallback qui reconstruisait le bundle est retiré. Sur Node, ce test échoue avec `sqlite_handle_expired` après publication de la génération 2. |
| TEST-06 | Les trois `kind: 'rename'` sont remplacés par `library.renameGame`. Le titre de dérive, la différence de digest et le titre restauré exact sont contrôlés. Une action inconnue lève `unknown_edit` avant le sceau de mutation. |
| TEST-07 | Le OR permissif du curseur 500 est retiré. Le test exige la lecture de 500, un commit ultérieur strictement supérieur, et l'absence de régression sur les séries de copie. |
| TEST-08/09 | Score non vide. Vingt lectures diagnostiques concurrentes sans port voient le même curseur 500 en phase `copying`. Le KV des tests de boot n'est plus un `MemoryKeyValueStorage` nu. |
| TEST-10/17 | Le watchdog est lu à l'exécution (`stallAfterMs === 15000`). Le poller est arrêté dans `finally`. |
| TEST-11 | Après annotation, la session est réattachée et l'annotation est lue sans reconstruire le bundle. Les handles Node restent injectés. |
| TEST-02 à 04 | Les tests moteur restent. Le parcours produit autonome est séparé et n'accepte plus un échec masqué. |
| TEST-05, 12, 14 | Hors du critère décisif de ce lot. Les assertions textuelles existantes ne sont pas devenues des preuves produit. |
| TEST-13 | Le récepteur Android réel n'est pas exercé. |
| TEST-15/16/18 | Les reproductions vc4 sont conservées. Le typecheck des tests est ajouté. Le repositionnement des coupures autour du commit final reste aux lots 1 et 2. |

## Fixtures

Générées en exécutant le code des révisions vc10 et vc11, puis copiées ici. Les empreintes SHA-256 du manifeste ont été revérifiées.

- vc11 : génération 7, intention présente, journal `copying`, curseur 500, 497 lignes de génération 8, score non vide, titre de dérive `Lot0-Drift-Title`, titre cible `Lot0-Target-Title`.
- vc10 : l'entrée de restauration de cette révision a laissé `unsupported WHERE clause: key='fixture.02c'`. La génération 8 était déjà publiée. Cet état est enregistré tel quel.

## Commandes

```bash
cd artifacts/mobile
pnpm typecheck
node scripts/lot0-negative-controls.mjs
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test lib/gameLibrary/sqlite/__tests__/*.test.ts
```

## Résultats bruts retenus

`pnpm typecheck` : code 0. L'application et les tests passent le typecheck.

`node scripts/lot0-negative-controls.mjs` : code 0, parce que les trois garanties violées ont échoué :

- rename : `'Lot0-Drift-Title' !== 'Lot0-Target-Title'`
- progress : `no later commit advanced past cursor 500`
- reattachment : `false !== true`

Suite SQLite : 197 tests, 196 réussis, 1 échec.

Échec conservé :

```text
not ok 69 - published restore entry point restores a mutated real .anychess file
error: 'sqlite_handle_expired'
```

Sonde après cet échec : génération `2`, intention vide, titre de génération 2 `Synth 0`, port produit absent, exception `sqlite_handle_expired`.

Les tests vc10, vc11 G7→G8 au curseur 500, contrôles négatifs, boot scellé, boot au curseur 500 et reprise G7→G8 ont réussi dans cette suite.

## Limites restantes

- Le parcours produit Node du TEST-01 reste rouge. Le fallback n'est pas rétabli.
- Les boots Node injectent encore `openDb` et `reopen`, parce que le chargeur Node ne peut pas ouvrir Expo SQLite.
- Le récepteur Android, Hermes, SAF et l'état actuel du Pixel ne sont pas couverts.
- Un succès Node ne qualifie ni Android ni le Pixel.
- Les coupures ne sont pas repositionnées autour du commit final. Ce travail appartient aux lots 1 et 2.
- Quatre tests déjà rouges sur le HEAD audité restent rouges : `authReliability` retry/abandon, `authReliability` retry annulé, `openingRevisionPlanNote` texte de `review.tsx`, `openingPr02Hardening` pool de révision après déplacement de dossiers. Ils ont été rejoués sur ce HEAD sans les changements du lot 0.
