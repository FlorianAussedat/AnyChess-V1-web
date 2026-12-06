# Lot 02 — Fiches pédagogiques (0.0.8)

Branche : `cursor/openings-folder-sheets-01-c3c4`  
Base : `major-update/0.0.8`  
Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée** (pas d’appareil).

## Audit de l’existant

| Besoin | Existant | Écart |
|--------|----------|-------|
| Fiche dossier liée à un id stable | — | À créer |
| « Fiche » dans les docs/stats | Fiche **ligne** (`stats-line`) / pédagogie SRS | Hors périmètre lot 02 |
| Commentaires PGN | `collectPgnCommentUnits`, annotate, fingerprint | Réutilisé en lecture seule |
| Sidecar hors `repertoire.v2` | `openingEnrichments`, mastery | Pattern repris |
| Corpus SQLite `kv_docs` | mastery + enrichments | Sheets ajoutés |
| Lecteur / study `fileId`+`nodeId` | `app/openings/study.tsx` | Réutilisé |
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
| Duplication dossier | `cloneSheetToFolder` disponible (copie profonde ids) |
| Suppression dossier | `pruneFolder` + tombstone |
| Suppression PGN source | Lien marqué `sourceMissing` ; **position FEN conservée** |
| Changement de compte | Document syncable / isolation cloud existante |
| Parent vs enfant | Fiches indépendantes ; l’aperçu n’affiche que la fiche du dossier courant |

## Fonctionnalités livrées

1. Aperçu compact en tête de dossier (`FolderSheetCompactCard` sur `[folderId]`) + accès Gérer (icône livre).
2. Lecture complète / édition (`app/openings/folder-sheet.tsx`).
3. Sections optionnelles (catalogue 14 + custom) ; **aucune section vide en lecture**.
4. Rédaction manuelle markdown-lite (paragraphes, listes, titres, `**gras**`).
5. Import texte collé / fichier `.txt` avec prévisualisation, sélection, dédup.
6. Extraction commentaires PGN du sous-arbre : fichier, chemin SAN, texte original, FEN si calculable, accès study — **sans reformulation ni écriture PGN**.
7. Positions pédagogiques (FEN, orientation Blancs/Noirs, annotations %cal/%csl snapshot).
8. Références (URL externe / citation texte) ; association partie bibliothèque préparée côté modèle.
9. Export Share texte + JSON (préparation sauvegarde lot 09).
10. i18n FR/EN.

## Non-objectifs (respectés)

- Pas d’IA / reformulation automatique.
- Pas de scrap parties externes.
- Pas de changement stats / SRS / sélection de lignes.
- Pas d’EAS / APK / versionCode.

## Tests

```text
typecheck OK
node … openingFolderSheetsLot02.test.ts → 9/9
i18nCoverage OK
previewCompatibility (SYNCABLE length 21) OK
```

Comparaison base : seuls les asserts liés à `SYNCABLE_STORAGE_KEYS.length` (20→21) changent côté sync.

## Captures (maquettes Éclipse représentatives)

Voir `docs/openings-folder-sheets-captures/` :

- `compact.png` — aperçu en tête de dossier
- `create.png` — dossier vide, CTA discret
- `view.png` — lecture (sections remplies, lien study, position)
- `extract.png` — sélection commentaires PGN

> Captures HTML thématisées (pas Pixel natif). Ne pas les traiter comme recette appareil.

## Passation graphique Codex (éventuelle)

- Affiner densité typographique de `FolderSheetCompactCard` vs cartes PGN.
- Éditeur : saisie titre section custom via vrai champ (aujourd’hui titre défaut + rename).
- Sélection d’une partie `gameLibrary` depuis un picker dédié (modèle prêt, UI minimale URL/citation).
- Réordonner blocs/sections par drag (API `reorder*` déjà là).

## Checklist Pixel (différée lot 13)

Voir `docs/openings-0.0.8-cumulative-android-recipe.md` § Lot 02.
