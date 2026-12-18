# Lot 06 — Sync SQLite paginée (client + remote de test)

**Date :** 2026-12-18  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)  
**SHA base :** `9f6d6097`

Aucune modification de la base serveur de **production**. Aucune activation. Aucun bump `versionCode`.

---

## Livré

| Élément | Rôle |
| --- | --- |
| `librarySyncProtocol.ts` | Checkpoints locaux, outbox, received, conflicts, `transferLibraryJournal`, `MemoryLibrarySyncRemote` |
| `CloudRemote.gameLibraryRemote?` | Hook optionnel (Memory / futur serveur) |
| `CloudSyncEngine` | Boucle paginée si remote + `PREVIEW_LIBRARY_SQLITE_SYNC` |
| `probePaginatedLibrarySyncReadiness` | Prêt seulement si `sqlite_v1` **et** flag sync |
| Blob KV `gameLibrary` | Reste suspendu (`library_sync_not_ready`) |

## Preuves automatisées

| Cas | Résultat |
| --- | --- |
| Interrupt push offline + reprise sans doublons | PASS |
| Conflit même révision / digests divergents | PASS |
| Flag sync OFF → readiness false | PASS |
| Curseur upload non régressif | PASS |

## Serveur production

**Non modifié.** Le remote mémoire valide le protocole. Un RPC Supabase dédié exigera un GO serveur séparé avant tout déploiement.

## Verdict étape

**GO technique** protocole client + remote test.  
**NO GO** activation sync Preview / déploiement serveur.
