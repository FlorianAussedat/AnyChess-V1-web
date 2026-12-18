# Lot 06 — Synchronisation bibliothèque publiée

**Date :** 2026-12-18  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)

Aucune activation Preview. Aucune fusion. Aucun contrat serveur nouveau déployé.

---

## Objectif

Fiabiliser le comportement cloud tant que le protocole paginé SQLite n’existe pas : ne plus faire échouer toute la passe sync sur `consumer_suspended` du blob `gameLibrary`, sans pousser ni écraser une bibliothèque publiée.

## Livrables

| Élément | Rôle |
| --- | --- |
| `publishedLibrarySync.ts` | `probeLibrarySyncReadiness`, `library_sync_not_ready`, détection d’erreur suspendue |
| `readSyncableDocsWithSuspend` / `writeSyncableDocs(..., suspendedKeys)` | Lit/écrit les autres documents ; omet `gameLibrary` si publié |
| `CloudSyncEngine` sync loop | Ignore push/merge/apply des clés suspendues |

## Protocole futur (non implémenté)

1. Révisions / curseurs par génération SQLite (pas LWW blob entier).  
2. Pull/push paginé des parties + tombstones.  
3. Conflits explicites local/distant/report.  
4. Changement de compte / espaces stationnés alignés sur `workspaceControl`.  
5. GO serveur + client avant de retirer `library_sync_not_ready`.

## Preuves (`lot06SyncGate.test.ts`)

| Cas | Résultat |
| --- | --- |
| `async_v1` → readiness true | PASS |
| Après publish → `library_sync_not_ready` | PASS |
| Prefs lisibles malgré `gameLibrary` suspendu | PASS |
| Facade corpus refuse le blob publié | PASS |

`previewCompatibility` (Dev↔Preview répertoires) reste vert — chemin KV inchangé.

## Blocage significatif

**Sync SQLite paginée absente.** Tant qu’elle n’existe pas, une activation Preview avec bibliothèque cloud ne peut pas être GO.

## Verdict étape

**GO technique** pour la garde « sync refusée / autres docs OK ».  
**NO GO** sync complète bibliothèque publiée.
