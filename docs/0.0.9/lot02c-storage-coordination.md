# 02C · coordination commune du stockage (passe 5)

Branche `cursor/library-product-02c-252d`, PR brouillon #233. Aucune activation distribuée.

## Objectif

Serialiser les opérations exclusives qui touchent plusieurs moteurs (bibliothèque SQLite, corpus openings, AsyncStorage / SharedDocuments, score, sync, changement de compte) sans prétendre qu’une seule transaction SQLite couvre tous les fichiers.

## Mécanisme

Fichier : `artifacts/mobile/lib/storage/storageCoordination.ts`

| Élément | Rôle |
|---|---|
| `runStorageExclusive(kind, owner, fn)` | Hold process-local pour les kinds bibliothèque / restore / score / préférences ; délègue les kinds cloud à `CloudOperationCoordinator` |
| `inspectDurableStorageBarrier(db, owner)` | Lecture seule des meta `restore_intent`, `restore_lock`, `preparing_generation`, journal non publié, `publication_uncertain` |
| `classifyStorageFailure` | Diagnostic FR/EN (archive absente, quota, disque, SQLite verrouillé, propriétaire, etc.) — jamais un reset |
| `storage_barrier` meta | Intent durable best-effort pendant un hold local |
| `legacyAccess.reserveLibrary` | Refuse une réservation si un restore / account-switch cloud est déjà tenu |
| `assertStorageWritable` / `productStorageServices` | Garde pour les écrivains produit |

Kinds exclusifs locaux : `library-migration`, `library-restore`, `workspace-restore`, `library-mutation`, `score-restore`, `preferences-batch`, `shared-documents-batch`.

## Risques traités

- Deux restaurations concurrentes → `storage_busy` / cloud `busy`.
- Lecture d’un état partiel → barrière + `consumer_suspended` sur legacy ; boot refuse avec diagnostic.
- Promesse rejetée → `finally` libère le hold et efface `storage_barrier`.
- `migration_lock` publié seul n’est plus traité comme migration interrompue (évite les faux positifs au démarrage).

## Limites assumées

- Pas de transaction atomique multi-fichiers.
- Le hold process-local ne couvre pas un second processus Android ; la reprise s’appuie sur les meta durables + journal workspace.
- Les écritures score / préférences historiques ne passent pas encore toutes par `assertStorageWritable` sur le chemin distribué (activation toujours refusée).

## Démarrage

`runStorageMigrations` inspecte la barrière durable avant `assertLegacyLibrary`. Une restauration workspace interrompue produit `StartupBlocked` avec `diagnosis` (FR/EN), sans reprise automatique ni reset.
