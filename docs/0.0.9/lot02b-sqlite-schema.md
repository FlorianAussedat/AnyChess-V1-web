# 02B · Schéma SQLite de la bibliothèque de parties

Destination hébergée dans la base corpus existante `anychess_openings_v1.db`. Pas de nouvelle base indépendante.

## Versions distinctes

|Couche|Clé / mécanisme|Valeur 02B|
|---|---|---|
|Marqueur applicatif AsyncStorage|`anychess.storage.schemaVersion`|reste `2` (lot 02A)|
|PRAGMA SQLite|`user_version`|reste `0` (invariant 02A ; futures valeurs refusées)|
|Moteur openings|`meta.engine`|`sqlite_v1`|
|DDL bibliothèque|`meta.library.schema`|`1` — futures `>1` refusées en écriture|
|Backend actif bibliothèque|`meta.library.active_backend`|`async_v1` (jamais basculé en 02B)|
|Document historique|clé `anychess.gameLibrary.v1`, payload `version: 2`|inchangé|

## Tables

Clés composées `(workspace_id, generation, …)`. Propriétaire explicite via `workspace_id` (aligné sur `workspace.control.v1`). Génération isolée pour migration future.

### `game_library_meta`
Métadonnées par espace/génération (`active_generation`, digests locaux, etc.).

### `game_folders`
Dossiers et sous-dossiers. `system_key='unfiled'` pour le dossier système. FK parent composite (NULL autorisé). `revision` monotone.

### `games`
Identité stable `id`, dossier, empreintes `moves_fingerprint` / `content_fingerprint` / `annotation_fingerprint`, en-têtes JSON, FEN initiale, coups JSON, drapeaux variantes, colonnes de filtre (`white`, `black`, `result`, `game_date`), provenance (`platform`, `external_id`), `unknown_fields_json` (champs historiques inconnus), `analysis_meta_json` (badge d’analyse volontairement persisté, distinct du cache Stockfish session). FK vers `game_folders`.

### `game_sources`
PGN original (`raw_pgn`), `raw_pgn_sha256`, `provenance_json`. Séparé de la liste pour ne pas matérialiser tous les PGN en mémoire.

### `game_annotations`
Carrés, flèches, surcharges NAG/commentaires, payloads libres par `kind`.

### `game_deleted_entities`
Tombstones (`game` \| `folder`) pour ne pas ressusciter via sync/restauration.

### `migration_operations`
Journal 02C : `operation_id` stable, `owner_id`, `source_revision`, `target_generation`, `state`, `progress_cursor`, compteurs, digests, reprise.

## Index

- `game_folders(workspace_id, generation, parent_id, sort_index)`
- `games(workspace_id, generation, folder_id, imported_at DESC, id)`
- `games(…, content_fingerprint)`, `games(…, moves_fingerprint)`, `games(…, annotation_fingerprint)`
- `games(…, white, black)`, `games(…, platform, external_id)`
- `game_deleted_entities(…, entity_kind)`
- `migration_operations(owner_id, updated_at)`

## Intégrité

- `PRAGMA foreign_keys = ON` sur la connexion (héritage 02A).
- FK composites dossiers → dossiers, parties → dossiers, sources/annotations → parties (`ON DELETE CASCADE` sur sources/annotations).
- `ensureGameLibrarySchema` refuse schéma incomplet, `library.schema` invalide ou futur, backend inconnu.
- Transactions `BEGIN IMMEDIATE`, file d’écriture unique (Expo / `NodeOpeningsSqlDatabase`), rollback sur erreur, pas de transaction distribuée avec AsyncStorage.
- Vérification propriétaire (`workspace.control.v1`) avant écritures métier.

## Couverture des données historiques

Conservés : PGN brut, coups, en-têtes, joueurs, résultat, dates, FEN initiale, variantes (drapeau + texte), commentaires/NAG dans coups et/ou annotations, carrés/flèches, provenance et ids externes, dossier, métadonnées, analyses volontairement sauvegardées, champs inconnus via `unknown_fields_json`. Export fidèle via `projectSnapshotV2({ includePgn: true })`.
