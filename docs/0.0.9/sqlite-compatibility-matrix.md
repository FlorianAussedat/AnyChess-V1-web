# Matrice de compatibilité SQLite (post Lot 03 + migration réelle)

**Date :** 2026-12-18  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)  
**Suite :** `compatibilityMatrix.test.ts`

---

## Matrice

| Domaine | Backend publié `sqlite_v1` + port | Preview KV (`async_v1`) | Preuve |
| --- | --- | --- | --- |
| Imports PGN / Lichess / Chess.com | `importPgnText` → `addGames` journal | KV `importPgnText` inchangé | Lot 03 + matrice |
| Ouvertures (corpus SQLite 0.0.8) | Indépendant ; facade KV non-bibliothèque OK | Inchangé | Matrice + openings suites existantes |
| Préférences utilisateur / device | Restent sur KV | Inchangé | Matrice + fixtures Pixel prefs |
| Progression / score | Hors blob bibliothèque ; gated sous exclusive | Inchangé | Suites score / coordination existantes |
| Statistiques ouvertures | Clés syncables hors `gameLibrary` | Inchangé | Sync suspend ne touche pas ces clés |
| Sauvegarde `.anychess` | Via **workspace port** uniquement | Legacy `createPersonalBackup` | Matrice + round-trip published |
| Restauration | `prepareWorkspaceRestore` / génération isolée | Chemins KV existants | Suites restore published |
| Sync cloud `gameLibrary` | **Suspendu** (`library_sync_not_ready`) | Blob LWW OK | Lot 06 |
| Sync autres documents | Continue si blob suspendu | OK | Lot 06 + previewCompatibility |

## Non-régression ciblée (cette passe)

| Suite | Résultat |
| --- | --- |
| `compatibilityMatrix.test.ts` | PASS |
| `realMigration.test.ts` | PASS |
| `lot06SyncGate.test.ts` | PASS |
| `lot03ImportPipeline.test.ts` | PASS |
| `lot1cRegression.test.ts` | PASS |
| `previewCompatibility.test.ts` | PASS |

## Limites

- Pas de rejeu Rehearsal A–J ni Pixel dans cette passe (preuves déjà acquises).  
- Sync SQLite paginée absente → activation cloud-bibliothèque NO GO.  
- Gros corpus : snapshot monolithique peut refuser (`library_page_required`) — pagination déjà requise.

## Verdict étape

**GO technique** pour la matrice Node ci-dessus.  
Compatibilité **cloud bibliothèque** : **NO GO** jusqu’au protocole Lot 06 complet.
