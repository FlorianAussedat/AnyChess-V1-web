# Lot 05B — Tests

Les tests utilisent de vraies bases SQLite Node (`node:sqlite`).

- `sqlitePreviewLot05bSyncFoundation.test.ts` : base neuve, migration vc5, atomicité de l’outbox, isolation.
- `sqlitePreviewLot05bHardening.test.ts` : parcours produit local et cloud, restaurations successives, opérations envoyées et acquittées, cycle de vie, digest schéma 2, interruptions de processus.

## Résultats sur `adf05260003ef66b0a7c542c2ff6cf2af8dbdeb1`

- Lot 05B : 81 succès.
- `test:sqlite-preview` : 340 succès Node, dont les tests du lot 04 bis, et 8 succès Metro.
- `test:game-library-sqlite` : 287 succès.
- Authentification (`authFlow`, `authReliability`, `previewAuth`) : 46 succès.
- Typecheck application et tests : succès.
- `check:android-pipeline` et `check:android-autolinking` : succès.

Aucune APK n’a été compilée. Aucune mesure appareil n’est revendiquée.
