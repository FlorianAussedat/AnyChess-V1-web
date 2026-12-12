# 02B · Architecture SQLite de la bibliothèque de parties

## Décision proposée à Florian

La destination SQLite est construite **dans la base corpus existante**, derrière une interface de dépôt, **sans activer** le nouveau backend et **sans migrer** `anychess.gameLibrary.v1`. Lot 02C reste distinct. Conserver le brouillon jusqu’à revue.

Base d’intégration : `major-update/0.0.9` après fusion autorisée de #228 (`8977a90c90cd85da2aa0c61f3502045eb987e427`). Branche `cursor/game-library-sqlite-02b-ea59`. Aucune intervention sur 0.0.8, main, #224 ou Supabase. Aucun APK ni `versionCode`.

## 1. Architecture retenue

Étendre `anychess_openings_v1.db` (choix audit / architecture cible). Tables `game_*` + `migration_operations`. `GameLibraryStore` continue d’utiliser AsyncStorage. Activation contrôlée uniquement via `meta.library.active_backend` (reste `async_v1`).

Code : `artifacts/mobile/lib/gameLibrary/sqlite/*`, adaptateur réel `NodeOpeningsSqlDatabase` pour tests Node.

## 2. Schéma et index

Voir [lot02b-sqlite-schema.md](lot02b-sqlite-schema.md).

## 3. Garanties d’intégrité

- Identité stable, propriétaire (`workspace_id`), génération, révisions.
- FK composites, tombstones, file d’écriture, `BEGIN IMMEDIATE`, rollback, refus des schémas futurs (`user_version` et `library.schema`).
- Pas de transaction distribuée SQLite ↔ AsyncStorage.

## 4. Couverture des données historiques

PGN original, coups, en-têtes, joueurs, résultat, dates, FEN, variantes, commentaires, NAG, annotations (carrés/flèches), provenance, ids externes, dossiers, métadonnées, analyses volontairement sauvegardées, `unknown_fields_json`. Projection fidèle `projectSnapshotV2`.

## 5. Stratégie de déduplication

Empreintes distinctes : coups seuls, contenu (contrat actuel `fingerprintGame`), annotations + PGN. Relations : identique ; mêmes coups / annotations différentes ; multi-plateforme ; même FEN / parties différentes ; collision ; réimport modifié. **Jamais** écraser une partie annotée par un match coups-seuls. Les divergences sont conservées (nouvelles lignes ou skip explicite).

## 6. Cartographie `gameLibrary.v1` (consommateurs / producteurs)

|Domaine|Chemins principaux|
|---|---|
|Store / clé|`GameLibraryStore.ts`, `StorageKeys.gameLibrary` → `anychess.gameLibrary.v1`|
|Dossiers / non classées|`folders.ts`, `unfiledFolder.ts`|
|Import PGN|`importPgnGames.ts`, `importSelectedPgnGames.ts`, `importPipeline.ts`, `pickPgnFiles.ts`, `PersonalGameImport.tsx`, `PgnImportPanel.tsx`|
|Chess.com / Lichess|`fetchPublicGames.ts` → même pipeline d’import|
|Lecteur / analyseur|`gameReader/*`, `saveReaderGameToLibrary.ts`, `openPgnInAnalyzer.ts`, `parties/analyzer.tsx`|
|Favoris / enrichissements openings|séparés (`openingEnrichments`) — hors document parties|
|Recherche / filtres UI|écrans `parties/*`, listes store|
|Analyses persistées|badge retiré au load store ; session mémoire ; SQLite prévoit `analysis_meta_json`|
|Sync|`syncableKeys.ts`, `mergeDocuments.mergeGameLibrary`|
|Sauvegardes / restauration|`personalBackup/*`, inventaire / validateBusiness|
|Suppressions|`syncDeletedIds` / `game_deleted_entities`|
|Changement de compte|`accountSpace`, contrôles 02A, isolation `workspace_id` ; `CloudSyncEngine.discardRepertoireCache` invalide aussi `gameLibraryStore` (écart carte domaine corrigé)|

## 7. Résultats de tests

|Suite|Résultat|
|---|---|
|`gameLibrarySqlite.test.ts`|18/18|
|`lot02aNonRegression.test.ts`|4/4|
|`gameLibrarySqlitePerf.test.ts`|2/2|
|Rejeu `startup02a` + `guest02a` + openings corpus + `gameLibrary.test.ts`|67/67|

Scénarios couverts : bibliothèque vide ; 100 / 1k / 10k (et exploratoire 50k) ; grand PGN ; variantes/commentaires/annotations ; dossiers imbriqués ; déplacement ; suppression ; doublons/collisions ; réimport ; propriétaires / invité ; écriture interrompue ; rollback ; close/reopen fichier ; writers concurrents ; AsyncStorage saturé (refus d’écriture) + journal migration ; non-activation backend.

## 8. Performance

Voir [lot02b-performance.md](lot02b-performance.md). Édition/page SQLite = écritures ciblées (2), pas de rewrite global.

## 9. Compatibilité sauvegarde / cloud

Projections `projectLibraryForBackupV2` et `projectLibraryForSyncV1Document` conservent le contrat documentaire temporaire. Limite cloud : document entier encore exigé — signaler hors plafond, aucune réduction silencieuse, pas de changement Supabase, pas de double écriture permanente.

## 10. Risques résiduels (priorisés)

1. **Élevé** — Recette Android 02A toujours absente ; WAL / FK / perf natives non prouvés sur Pixel.
2. **Élevé** — Activation prématurée ou ancien binaire réécrivant AsyncStorage après une future bascule (02C doit verrouiller le chemin).
3. **Moyen** — Import avec détection de doublons coûteux sur très gros corpus si l’index ne tient pas en mémoire JS.
4. **Moyen** — Projection sync monolithique peut dépasser les plafonds cloud sans protocole paginé.
5. **Moyen** — Suite générale historiquement rouge (hors 02B) : comparer à baseline identique avant d’attribuer une régression.
6. **Faible** — Web : corpus toujours mémoire ; durabilité web hors scope 02B.
7. **Faible** — Favoris absents du domaine parties (openings only) ; recherche globale UI encore limitée aux dossiers (API SQLite `search` prête côté destination).

## 11. Préconditions lot 02C

Voir [lot02c-migration-contract.md](lot02c-migration-contract.md).

## 12. SHA GitHub

SHA du commit de code testé : `23fe1ac2f78c9c3d9fa63b7c5924309a0623663f`. Le HEAD exact de la PR brouillon est indiqué sur GitHub / description de PR pour éviter une référence circulaire dans ce fichier.
