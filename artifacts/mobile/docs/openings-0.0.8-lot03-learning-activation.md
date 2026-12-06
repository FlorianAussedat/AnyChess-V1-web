# Lot 03 — Apprentissage progressif & activation des révisions (0.0.8)

Branche : `cursor/openings-learning-activation-01-c3c4`  
Base : `major-update/0.0.8` (après merge #188 / lot 02, tip `cb21c9d`)  
Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 04 **non démarré**.

## 0. Intégration lot 02

- HEAD validé : `30f9577` sur #188
- Fusionné dans `major-update/0.0.8` → `cb21c9d`
- Limitations LWW fiches + checklist Pixel différée conservées

## Audit de l’existant

| Besoin | Existant | Écart lot 03 |
|--------|----------|--------------|
| Activation révision | `folder.enabled` ∧ `file.enabled` (`reviewActivation.ts`) | Grain **fichier/dossier** seulement |
| Connaissances | États pédagogiques `unworked/learning/acquired/consolidate` | OK — ne pas recalculer |
| SRS / due | `openingRevision/*` adaptive + ledger stats | OK — filtrer le pool |
| Sélection | `listReviewPoolEntries` → intelligent / random / errors | Ne filtrait pas les lignes |
| Import | `enabled: true` par défaut | Activait tout le fichier en révision |
| Identifiants | `openingLineKey(fileId, pathId)` | Réutilisés |
| Menus fin | `buildOpeningExerciseEndMenu` | Pas d’« Ajouter aux révisions » |

**Décision :** étendre l’existant (pas de système parallèle). Garde-fous dossier/fichier conservés ; **opt-in ligne** en sidecar SQLite.

## Architecture

- Document syncable `anychess.openingReviewLineActivation.v1` (corpus SQLite `kv_docs`)
- Clé ligne = `fileId:pathId` (= `openingLineKey`)
- Dimensions distinctes :
  - **A.** Connaissances (pédagogie / ledger) — inchangées
  - **B.** Éligibilité révision (`activated: boolean`) — volontaire
- Merge LWW par entrée + tombstones `line:…` (préparation sync)

### Migration

1. Premier chargement : pour chaque fichier **déjà** `isFileEnabledForReview`, toutes ses paths actuelles → `activated: true`
2. `migratedAt` posé → mode opt-in (clé absente = **non** activée)
3. Nouveaux imports : `enabled: false` + aucune activation ligne
4. Pas d’activation massive silencieuse des lignes historiquement inconnues hors pool déjà sélectionné
5. Désactivation ne touche jamais historique / connaissances / annotations

## Règles d’activation

| Action | Effet |
|--------|-------|
| Activer ligne | `activated=true` ; n’efface pas le SRS |
| Désactiver ligne | hors pool auto ; historique conservé |
| Réactiver | retrouve l’état ; éligibilité via règles SRS existantes |
| `setFileEnabled(true)` | active toutes les paths courantes du fichier |
| `setFolderEnabled(true)` | active les paths du sous-arbre (+ files enabled) |
| Import / création | hors révision jusqu’à activation volontaire |
| Doublon / duplicate folder | remap des activations sur nouveaux `fileId` |

Proposition après réussite autonome : menu fin **« Ajouter aux révisions »** (jamais auto).  
Pas d’activation sur consultation PGN, révélation ou sortie d’exercice.

## Matrice des stratégies

| Stratégie | Respecte activation ligne | Notes |
|-----------|---------------------------|-------|
| Intelligent | **Oui** (`pickNext` / `planOpeningRevisionSession`) | Pool filtré ; pas de fallback désactivé |
| Aléatoire | **Oui** | Idem |
| Erreurs | **Oui** | Idem |
| Ciblée dossier/variante | **Oui** (via même pool) | |
| Apprentissage manuel / study Play-Réciter | **Indépendant** | Ligne désactivée toujours jouable |

Pool vide → UI « Aucune ligne activée » + découvrir / activer — **jamais** lancer une ligne inconnue silencieusement.

## UX

- Carte `FolderLearningProgressCard` (partition exclusive donut + légende + sous-dossiers 3 états)
- Menus fin enrichis (`add-to-review`, `learn-another`, `return-to-folder`)
- Terminologie UI : **connaissances** (pas « maîtrise » dans les nouvelles chaînes)
- Thème Éclipse ; pas de dashboard intelligent complet (lots 05/06)

## Tests

```text
typecheck OK
openingReviewActivationLot03.test.ts → 10/10
reviewPool.test.ts OK
openingFolderSheetsLot02.test.ts OK (SYNCABLE 22)
previewCompatibility OK
reciteEndMenuUi OK
```

## UX wiring (follow-up in same PR)

- `OpeningGameScreen` / `ReciteEndPanel` : « Ajouter aux révisions » branché (jamais auto)
- Écran révision : empty-state `noActivatedLines` + découvrir / gérer
- Filtres dossier : partition connaissances × activation (compteurs non exclusifs)
- Gestion : confirmation du nombre de lignes nouvellement activées

## Captures / inspiration

- `docs/openings-lot03-learning-activation-mock.png`
- `docs/openings-lot03-learning-path.png`

## Passation graphique Codex (éventuelle)

- Affiner donut SVG vs barre segmentée
- Cases 3 états alignées maquette (carré / moins / plein)
- Empty-state révision sans ligne activée

## Checklist Pixel

Différée → lot 13 · voir `docs/openings-0.0.8-cumulative-android-recipe.md` § Lot 03.
