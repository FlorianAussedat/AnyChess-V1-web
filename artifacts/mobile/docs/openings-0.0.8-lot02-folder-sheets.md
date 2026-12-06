# Lot 02 — Fiches pédagogiques (0.0.8)

Branche : `cursor/openings-folder-sheets-01-c3c4`  
PR : [#188](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/188) (brouillon)  
Base : `major-update/0.0.8`  
Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée** (pas d’appareil). Lot 03 **non démarré**.

## Audit de l’existant

| Besoin | Existant | Écart |
|--------|----------|-------|
| Fiche dossier liée à un id stable | — | Créé |
| « Fiche » dans les docs/stats | Fiche **ligne** (`stats-line`) / pédagogie SRS | Hors périmètre lot 02 |
| Commentaires PGN | `collectPgnCommentUnits`, annotate, fingerprint | Réutilisé en lecture seule |
| Sidecar hors `repertoire.v2` | `openingEnrichments`, mastery | Pattern repris |
| Corpus SQLite `kv_docs` | mastery + enrichments | Sheets ajoutés |
| Lecteur / study `fileId`+`nodeId`+`ply` | `buildViewCourseHref`, `seekOpeningStudyState` | Réutilisé (pas `focusPly`) |
| Mini-échiquier + %cal/%csl | `ChessBoard`, `openingBoardAnnotations` | Réutilisé |
| Export fichiers | `presentChessExport` / Share | Export texte/JSON fiche |

Aucune fiche pédagogique dossier n’existait avant ce lot.

## Architecture

- Document syncable `anychess.openingFolderSheets.v1` (version 1).
- Clé = `RepertoireFolder.id` (pas le nom) → survit rename/move.
- Stocké dans le corpus openings SQLite (`kv_docs`), hors AsyncStorage.
- Tombstones `folder:<id>` (delete fiche / delete dossier).
- Merge LWW par entrée + tombstones (prêt lots 09/10, non branché UI sync).
- **Jamais** écrit dans les PGN sources.

### Comportements cycle de vie

| Événement | Comportement |
|-----------|--------------|
| Rename / move dossier | Fiche inchangée (même `folderId`) |
| Duplication dossier | `duplicateFolder` → `cloneSheetToFolder` + remap `fileId` des liens/références PGN |
| Suppression récursive | `deleteFolderSubtree` → `pruneFolders` (tombstones) |
| Suppression PGN source | Lien marqué `sourceMissing` ; **position FEN conservée** |
| Changement de compte | `CloudSyncEngine.discardRepertoireCache` invalide aussi `openingFolderSheetStore` |
| Parent vs enfant | Fiches indépendantes ; l’aperçu n’affiche que la fiche du dossier courant |

### Limites LWW (lots sync futurs)

- Merge **dernier écrit gagne** par `folderId` + tombstones, sans merge de blocs/sections.
- Concurrent edits sur la même fiche = perte silencieuse d’un côté.
- Pas de CRDT / OT ; pas d’UI de conflit.
- Les PGN sources restent hors document (liens soft).

## Passe de fiabilisation (revue #188)

1. **FEN initial / Noirs au trait** — `startFenFromPgnHeaders` + `tryFenAfterPath(sans, startFen)` ; SetUp+FEN respectés.
2. **Before / after** — before → FEN/`nodeId` parent (position précédant le coup) ; after → FEN/`nodeId` du coup.
3. **Orientation** — `repertoireSideToOrientation(folder.side)` à l’import/extraction ; flip manuel en édition.
4. **IDs lecteur** — DFS `n{k}` aligné `parseReaderPgn` / `collectPgnCommentUnits` ; deep-link via `studyHrefForLink` → `buildViewCourseHref` (`ply`, pas `focusPly`) ; `gameIndex > 0` → pas de study (FEN conservée).
5. **Duplication / delete** — UI Gérer + `cloneSheetToFolder` + remap ; `deleteFolderSubtree`.
6. **Partie modèle** — `FolderSheetGamePickModal` (bibliothèque parties).
7. **Depuis study** — CTA même sans commentaire (`candidateFromStudyPosition`).
8. **Dédup** — `blockIdentityFingerprint` inclut FEN + lien + référence (même texte ≠ même identité pédagogique).
9. **Import batch** — `addBlocks` = une seule réécriture sidecar.
10. **Comptes / corpus** — discard cache fiche au switch ; clé corpus SQLite ; SYNCABLE = 21.
11. **Tests intégrés** — `openingFolderSheetsReliability.test.ts` (FEN, nested, multi-game, batch, clone/remap, wiring UI/service).
12. **UI édition** — rename section, reorder sections/blocs (chevron), refs URL/citation + partie bibliothèque.

## Fonctionnalités livrées

1. Aperçu compact en tête de dossier (`FolderSheetCompactCard`) + accès Gérer.
2. Lecture / édition (`folder-sheet.tsx`).
3. Sections optionnelles (catalogue + custom) ; **aucune section vide en lecture**.
4. Markdown-lite.
5. Import texte / fichier + dédup.
6. Extraction commentaires PGN (lecture seule).
7. Positions pédagogiques + orientation répertoire + flip.
8. Références URL / citation / partie bibliothèque / PGN répertoire.
9. Export Share texte + JSON.
10. i18n FR/EN.

## Non-objectifs (respectés)

- Pas d’IA / reformulation automatique.
- Pas de scrap parties externes.
- Pas de changement stats / SRS / sélection de lignes.
- Pas d’EAS / APK / versionCode / lot 03.

## Tests

```text
typecheck OK
node … openingFolderSheetsLot02.test.ts → pass
node … openingFolderSheetsReliability.test.ts → 12/12
i18nCoverage OK
previewCompatibility (SYNCABLE length 21) OK
```

## Captures (maquettes Éclipse représentatives)

Voir `docs/openings-folder-sheets-captures/` :

- `compact.png` — aperçu en tête de dossier
- `create.png` — dossier vide, CTA discret
- `view.png` — lecture
- `extract.png` — sélection commentaires PGN

> Captures HTML thématisées (pas Pixel natif).

## Checklist Pixel (différée lot 13)

Voir `docs/openings-0.0.8-cumulative-android-recipe.md` § Lot 02 et `docs/openings-0.0.8-lot02-pixel-checklist.md`.
