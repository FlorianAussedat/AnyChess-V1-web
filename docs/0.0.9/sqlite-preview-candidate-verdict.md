# Verdict — compilation d’une candidate Preview SQLite

**Date :** 2026-12-18  
**Branche :** `cursor/sqlite-lot1-atomicity-7282`  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)  
**HEAD de référence GO :** `0c981575` (+ commits suivants de cette passe)

Aucune fusion. Aucune activation effective. Aucun bump `versionCode`. Aucune APK distribuée. Aucune modif base serveur **production** (`zqfxnzwtptepulmgpxhb`).

---

## Blocages demandés par le GO (passe « RPC réels + isolé + Pixel »)

| Exigence | Livré | Verdict |
| --- | --- | --- |
| RPC Supabase sync bibliothèque (hors prod) | SQL préparé `20261218120000_library_sync_events.sql` + `SupabaseCloudRemote.gameLibraryRemote` | **GO technique** / **NO GO** apply prod |
| Serveur isolé client↔RPC (pas Memory-only) | Postgres local + shim PostgREST-shaped + `library-sync-isolated-e2e.mjs` (2 appareils, isolation owner, interrupt) | **GO technique isolé** |
| Auth MCP Supabase hébergé | Refus utilisateur (« Declined Supabase ») | **NO GO** projet hébergé isolé via MCP |
| Docker / GoTrue+PostgREST containers | `docker` absent sur l’agent | **NO GO** pile lot13d-auth-rest |
| Qualification upgrade Preview sur émulateur | `adb` présent, binaire `emulator` / AVD **absent** | **NO GO** campagne Pixel/émulateur |
| APK interne Preview | Non construite (outil émulateur manquant ; hors GO sans besoin) | **NO GO** |

Preuves SQL : `bash scripts/library-sync-postgres-check.sh`  
Preuves client↔SQL : `node --experimental-strip-types --import ./artifacts/mobile/scripts/register-tsx-loader.mjs scripts/library-sync-isolated-e2e.mjs`

## Ce qui reste pour un GO activation Preview Pixel

1. **GO Florian** auth MCP Supabase *ou* projet isolé + secrets (hors prod) *ou* Docker pour GoTrue/PostgREST.  
2. **Émulateur / device** avec AVD ou Pixel + signature Preview pour upgrade (migrate, backup, restore, rollback).  
3. **GO activation** flags `PREVIEW_LIBRARY_SQLITE_*` — toujours `false`.  
4. **GO apply** des RPC sur un projet non-prod (jamais prod sans GO explicite).  
5. **Bump `versionCode` / merge / distribution** — toujours hors périmètre.

## Verdict argumenté

| Option | Verdict | Motif |
| --- | --- | --- |
| Candidate Preview **activation SQLite** pour Pixel | **NO GO** | MCP Supabase refusé ; pas d’émulateur/AVD ; flags OFF ; prod intacte |
| Code sous gates + RPC préparés + preuve Postgres isolée | **GO technique** | Contrats SQL + e2e client↔RPC isolé verts ; Memory non exclusif |
| Fusion / bump / APK / prod maintenant | **NO GO** | Arrêt obligatoire respecté |

**Verdict global pour une candidate Preview Pixel à activation SQLite : NO GO.**

**Motifs précis :** Declined Supabase (MCP) ; Docker absent ; emulator/AVD absent ; activation et prod explicitement non autorisées.
