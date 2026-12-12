# 02B · Schéma SQLite de la bibliothèque de parties

Destination dans `anychess_openings_v1.db`. Pas de nouvelle base.

## Versions distinctes

|Couche|Mécanisme|Valeur|
|---|---|---|
|AsyncStorage app|`storage.schemaVersion`|`2` (02A)|
|PRAGMA|`user_version`|`0` (refus futur)|
|Moteur|`meta.engine`|`sqlite_v1`|
|DDL lib|`meta.library.schema`|`1` (refus `>1`)|
|Backend live|`meta.library.active_backend`|`async_v1` uniquement en 02B|
|Document|clé `.v1`, payload snapshot|`version: 2`|

## Générations

|Rôle|Où|
|---|---|
|Pointeur actif / préparation / validé non publié|`game_library_meta` avec **`generation = 0`** (plan de contrôle)|
|Données (dossiers, parties, sources…)|`generation >= 1`|
|`prepareGeneration(n)`|écrit `preparing_generation` en gen 0 **sans** changer `active_generation`|
|Publication backend SQLite|**interdite** en 02B|

## Tables

`game_library_meta`, `game_folders`, `games`, `game_sources`, `game_annotations`, `game_deleted_entities`, `migration_operations` — clés composées `(workspace_id, generation, …)`, FK composites, index dossier/date, content/moves/annotation fingerprints, joueurs, `platform+external_id` (pas d’index métier « tout FEN initial » pour la dédup batch).

## Intégrité applicative

- Propriétaire : liaison `workspace.control.v1` obligatoire ; `pending` refuse ; pas de défaut guest.
- Instance obsolète : après `owner_mismatch`, `repository_retired` jusqu’à `reattachToBoundOwner()`.
- Génération active : `ensureActiveGeneration` exige `{ allowPublish: true, reason }` (pas de publication accidentelle).
- Dossiers : pas de self-parent, pas de cycle, unfiled protégé.
- JSON métier : corruption ≠ absence ; projection incomplete refusée.
- Projection backup : annotations groupées + digest PGN + formes métier ; jamais « valide » si incomplète.
- Dédup : `identical` seulement si empreinte `identity` complète égale.
- Transactions : file unique, `BEGIN IMMEDIATE`, handle `tx` exclusif dans les callbacks.

## Couverture historique

PGN brut, coups, en-têtes, joueurs, résultat, dates, FEN, variantes, commentaires, NAG, annotations (carrés/flèches), provenance, ids externes **qualifiés plateforme**, dossier, métadonnées, analyses volontairement sauvées, `unknown_fields_json`.
