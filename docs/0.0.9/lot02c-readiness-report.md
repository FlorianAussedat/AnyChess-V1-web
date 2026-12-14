# 02C · décision après la sixième passe de #233

Base de départ vérifiée sur GitHub avant écriture : `1c2f0b72cee988b305e09a65d545219abb4502ff`, branche `cursor/library-product-02c-252d`. PR brouillon. Aucun changement de schéma incompatible, de version distribuée Stable/Preview/Lab, de Supabase ou de politique d’activation. SHA final consigné sur la PR et au point 12.

**Décision — A · PRÊT POUR UNE APK DE RECETTE ANDROID ISOLÉE.** Les quatre blocages de la passe 5 (package Expo isolé, injection des écrans, gates score/préférences, harnais de preuves physiques) sont levés sous Node et raccordés aux parcours produit. Aucun APK n’a été construit : la construction reste une décision explicite de Florian. L’activation sur installations existantes reste refusée.

## Maturité (passe 6)

| Fonctionnalité | Implémentée | Testée Node | Testée Storage Lab | Raccordée services produit | Raccordée écrans | Testée Android physique | Suspendue | Restant | Bloquante avant APK recette | Bloquante avant activation |
|---|---|---|---|---|---|---|---|---|---|---|
| Coordination exclusive multi-moteurs | Oui | Oui | Non (Lab inchangé) | Oui (fabrique + gates) | Oui (score/prefs) | Non | Activation | Preuve appareil | Non | Oui |
| Diagnostic démarrage FR/EN | Oui | Oui | Non | `runStorageMigrations` | Message existant | Non | Reprise auto | Écran reprise workspace | Non | Oui |
| Mutations ciblées bibliothèque | Oui | Oui | Non | Store rehearsal | Via store actif | Non | Client distribué | Preuve native | Non | Oui |
| Archives migration immuables + sceaux | Oui | Oui | Non | Backup live projeté | Non | Non | — | Preuve native | Non | Oui |
| Fabrique `ProductStorageBundle` | Oui | Oui | Non | Services isolés | Injection active | Non | Singleton historique distribué | — | Non | Oui |
| Variante Expo `rehearsal` isolée | Oui | Oui | Distincte du Lab | Package / DB / extras | Entrée produit | Non | Activation | APK décision utilisateur | Non (config prête) | n/a |
| Session boot rehearsal → écrans | Oui | Oui | Non | `ensureProductRehearsalSession` | `_layout` + store actif | Non | Distribué | Exécution Pixel | Non | Oui |
| Gates score / préférences | Oui | Oui | Non | `gateStorageWrite` | Writers gated | Non | — | Preuve concurrente native | Non | Oui |
| Harnais frontières physiques | Oui | Oui | Non | `physicalRehearsal` + restore | Breakpoints | Non | — | Force-stop appareil | Non (harnais prêt) | Oui |
| Comptes / invité / CloudSync isolé | Oui | Oui | Non | Branche isolée | Non | Non | Sync SQLite | Caches natifs | Non | Oui |
| Restauration multi-documents | Oui | Oui | Non | Services + frontiers | Non | Non | UI reprise explicite | UI boot | Non | Oui |
| Imports lot 03 | Non | — | — | — | — | — | Oui | Lot 03 | Non | Maintenir suspension |
| Sync bibliothèque SQLite | Refus | Oui | Non | Garde | — | Non | Oui | Lot 06 | Non pour local | Oui cloud |

## Rapport final (12 points)

### 1. Problèmes identifiés

- Passe 5 : écrans encore sur singleton AsyncStorage ; pas de package Expo isolé ; score/préférences non gateés ; aucune frontière de force-close produit.
- Passe 6 : la session de boot devait aussi publier une bibliothèque synthétique et injecter le store, sinon l’APK isolée resterait sur le chemin historique. Le sceau `fixture.02c` bloquait le boot produit ; la vérification native du fichier DB utilisait le nom distribué.

### 2. Corrections effectuées

1. Variante Expo / EAS `rehearsal` (`com.anychess.storage.rehearsal`, DB/KV/score préfixés, Supabase/cloud off, entry produit).
2. `getActiveGameLibraryStore` branché sur parties, import PGN, sélecteur dossiers, lecteur/analyseur.
3. `gateStorageWrite` sur `appendScoreEvent` et `PreferencesStore.writeDocument` ; DB score/openings résolues en rehearsal.
4. `physicalRehearsal` + accroches restore (`maybeForceCloseAt`) + rapport anonymisé.
5. `ensureProductRehearsalSession` + hook `_layout` ; `MigrationLabKind` / `rehearsalKind` `android_product_rehearsal`.
6. Boot : autoriser le sceau fixture uniquement si `isProductRehearsalRuntime()` ; résoudre le nom de DB pour l’inventaire natif.

### 3. Garanties de conservation

- Aucune migration automatique, aucun reset, aucune purge de sources sur Stable/Preview/Dev.
- `ANDROID_PRODUCT_REHEARSAL=false` compilé ; `extra.productRehearsal` limité au package isolé.
- Archives `archive.*` non réécrites par les éditions post-migration.
- Barrière commune : writers score/prefs refusés pendant exclusive restore/migration.
- Storage Lab vc13 et versionCodes Stable/Preview/Lab inchangés.

### 4. Résultats détaillés des tests

| Contrôle | Résultat |
|---|---|
| TypeScript `--noEmit` | OK |
| `npm run test:game-library-sqlite` | 120/120 |
| startup02a + guest02a | 31/31 |
| `npm run test:storage-lab` | 92/92 |
| `pass6RehearsalPrep` / variants / coordination / analysesLibraryUi (assert store actif) | OK |
| Metro Android / suite générale complète | non rejoués dans cette passe (hors APK) |
| Storage Lab code | non modifié côté moteur |

### 5. Performances comparatives

Inchangées vs passe 5 : voir [lot02c-mutation-performance.md](lot02c-mutation-performance.md). Création / renommage / déplacement bornés &lt; 2 s jusqu’à 5 000 parties sans nouvelle génération (Node). Pas de conclusion Android.

### 6. Croissance réelle du stockage

Pas de nouvelle campagne de volume. La variante rehearsal utilise des fichiers DB distincts (`rehearsal-openings.db`, `rehearsal-score-*`) dans un sandbox d’application séparé ; aucune croissance mesurée sur appareil.

### 7. Échecs préexistants expliqués

Hors périmètre de verdissage forcé (héritage passes 4–5) : authReliability, conditionalRemote, largeRestore, syncResilience, pixelSignOut, storageQuota, authHost.integration (EPERM), openingFolderTree / openingPr02Hardening / uniformReviewDraw, UI navigation copy / revision notes / whitePerspective / postGameGrade. Aucune assertion assouplie pour verdir.

### 8. Risques résiduels

- Aucune preuve encore prise sur téléphone (force-stop PID, digests natifs).
- UI de reprise workspace au boot toujours absente (diagnostic seulement).
- Hydrate cloud au boot produit toujours appelé ; réseau doit rester coupé en recette.
- Préfixe KV documenté dans extras mais isolation réelle = package Android séparé.

### 9. Arbitrages produit

- Recette sur package dédié plutôt que Preview/Lab : parcours UI produit sans contaminer Lab vc13 ni Stable.
- Migration synthétique `android_product_rehearsal` autorisée uniquement avec sceau `fixture.02c` + runtime rehearsal.
- Décision APK séparée de toute activation réelle.

### 10. Conditions restantes avant APK de recette

1. Accord explicite de Florian pour construire l’APK `rehearsal` (sansCredentials).
2. Consiger SHA, appareil, espace libre, mode avion avant install.
3. Suivre [lot02c-pixel-checklist.md](lot02c-pixel-checklist.md) passe 6.

### 11. Conditions restantes avant clôture du lot 02C

Matrice native exécutée (force-stop aux frontières, relecture indépendante), UI de reprise explicite si retenue, décision sur échecs préexistants restants, puis décision séparée d’activation. Lot 03 non démarré.

### 12. SHA final vérifié sur GitHub

Livrable fonctionnel passe 6 : `804530c67b0428c581a366341a2a1bc9f4b8587a`. Le HEAD exact de `cursor/library-product-02c-252d` / PR #233 (brouillon) est consigné dans le corps de la PR après push (vérifié sur GitHub).

## Verdict

**A — PRÊT POUR UNE APK DE RECETTE ANDROID ISOLÉE.**

Attendre la décision explicite de Florian avant toute construction d’APK. Activation sur installations existantes toujours refusée.
