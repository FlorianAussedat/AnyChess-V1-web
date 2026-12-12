# Contrat de migration 02C (préparation uniquement — lot 02B)

Ce document fixe les structures et interfaces. **Aucune copie de données utilisateur, aucune suppression de clés historiques, aucune bascule automatique** dans 02B.

## Objectif

Permettre une migration progressive de `anychess.gameLibrary.v1` (AsyncStorage) vers une génération SQLite isolée, avec reprise, validation et publication atomique.

## Journal `migration_operations`

|Champ|Rôle|
|---|---|
|`operation_id`|Identifiant stable dérivé de `owner + sourceRevision + targetGeneration` (SHA-256, sans aléa)|
|`owner_id`|Espace propriétaire|
|`source_revision`|SHA-256 du document AsyncStorage figé (ou de la chaîne vide si absent)|
|`target_generation`|Génération SQL destination, invisible tant que non publiée|
|`state`|`prepared` → `copying` → `validating` → `published` (ou `failed` / `aborted`)|
|`progress_cursor`|Curseur de reprise (lot / id)|
|`counters_json`|folders/games/sources/annotations/deleted/bytes|
|`digests_json`|digests source, génération cible, dernier lot|

Helpers 02B : `buildMigrationPlan`, `prepareMigrationJournal`, `resumeMigrationJournal`, `assertMigrationStateTransition`, `compareInventoryHints` dans `lib/gameLibrary/sqlite/migrationContract.ts`.

## Règles de reprise

1. **Préparation** — peut s’exécuter même si toute écriture AsyncStorage est refusée (journal SQL seul).
2. **Copie** — figer les écritures de la famille ; lots transactionnels ; curseur + digest du lot dans le même commit ; rejeu sans doublon via `operation_id` + curseur.
3. **Contrôle** — comparer compteurs, ids, liens, empreintes, PGN, digests ; fermer/rouvrir ; aucune ligne invalide rejetée silencieusement.
4. **Publication** — bascule atomique du pointeur de génération / `library.active_backend` dans une transaction SQL. Avant commit : ancien état. Après commit : nouveau.
5. **Conservation** — source AsyncStorage intacte jusqu’à validation explicite ultérieure. Pas de double écriture permanente. Pas de nettoyage automatique.

## Interdits (02B et début 02C)

- Copier de vraies bibliothèques utilisateur hors espaces synthétiques isolés.
- Supprimer ou réécrire `anychess.gameLibrary.v1`.
- Activer `library.active_backend = sqlite_v1`.
- Modifier le protocole Supabase.
- Supposer une transaction distribuée SQLite ↔ AsyncStorage.

## Préconditions avant d’engager 02C

1. PR 02B fusionnée et revue.
2. Recette Android 02A sur installation synthétique (toujours obligatoire avant diffusion).
3. Mesures natives des budgets disque / WAL pour la copie.
4. Décision produit confirmée sur annotations divergentes (déjà codée : ne pas fusionner silencieusement).
5. Scénarios 02C : AsyncStorage saturé, coupure à chaque lot, deux reprises, digests identiques.
