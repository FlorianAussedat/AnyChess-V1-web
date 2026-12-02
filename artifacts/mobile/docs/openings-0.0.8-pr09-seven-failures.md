# PR09 — Analyse des 7 échecs préexistants (suite générale)

| # | Test | Cause | Branche | Impact utilisateur | Préexistant ? | Correction | Résultat |
|---|------|-------|---------|--------------------|---------------|------------|----------|
| 1–2 | `storageQuota` / syncable key count `18` | `SYNCABLE_STORAGE_KEYS` passé à 20 (enrichissements + stats 0.0.8) | `major-update/0.0.8` + PR05/03 | Aucun (assert de fixture) | Oui (suite en retard sur le registre) | Assert dynamique `SYNCABLE_STORAGE_KEYS.length` / 20 | Vert |
| 3 | `previewCompatibility` « 18 categories » | Même cause (itère déjà le registre) | idem | Aucun | Titre obsolète / count | Aligné sur registre dynamique | Vert |
| 4 | `storageDiagnostics` count | Hardcode 18 | idem | Aucun | Oui | Mis à jour | Vert |
| 5 | `openingsLearnRestructure` / review | Assertait `pickReviewLineFromMemory` obsolète | PR06 | Aucun (API interne) | Oui après PR06 | Assert `resolveNextReviewPick` | Vert |
| 6 | `settingsUiLoader` | Import `vosk` / `expo-modules-core` non supporté sous Node strip-types | préexistant hors openings | Écran paramètres non chargé en test Node | Oui | Stubs loader + `VoskTechnicalDiagnostic` | Vert |
| 7 | `largeRestore` quota growth | Merge stats réécrivait `updatedAt` → croissance non bornée après settle | PR05 sync | Risque théorique de churn sync | Famille préexistante amplifiée 0.0.8 | Stabiliser `updatedAt` si payload identique + assert croissance ≤700KB | Vert |

Aucun test pertinent désactivé. Aucun seuil de quota artificiellement assoupli au-delà du comportement 0.0.8 justifié.
