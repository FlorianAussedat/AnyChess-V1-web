# Contrat de migration 02C (préparation — lot 02B)

Structures et interfaces uniquement. **Aucune copie utilisateur, aucune suppression de clés, aucune bascule** en 02B.

## Journal `migration_operations`

|Champ|Rôle|
|---|---|
|`operation_id`|Stable : SHA-256(`owner|sourceRevision|targetGeneration`)|
|`owner_id`|Doit concorder avec la liaison SQL active|
|`source_revision`|Digest hex 64 du document figé, ou `unreadable:<digest>` si illisible (**≠** digest du document vide)|
|`target_generation`|`>= 1`, distinct de `active_generation`|
|`state`|Transitions validées ; `published` / `aborted` terminaux|
|`progress_cursor`|Reprise|
|`counters_json` / `digests_json`|Formes strictes (6 compteurs ≥ 0 ; clés digest connues)|

Helpers : `buildMigrationPlan` (async), `prepareMigrationJournal`, `assertMigrationStateTransition`, mise à jour concurrente via `expectedUpdatedAt`.

## Règles

1. Préparation possible même si AsyncStorage refuse toute écriture.
2. `prepareGeneration` crée une génération invisible **sans** publier ni changer l’actif.
3. 02C devra valider lignes + curseur + digest de lot **dans la même transaction**.
4. Copie historique : **préserver chaque enregistrement**, sans déduplication automatique.
5. Publication atomique du pointeur / backend uniquement en 02C après contrôles.

## Interdits

Migration réelle, activation `sqlite_v1`, suppression historique, changement Supabase, assimilation illisible → vide.
