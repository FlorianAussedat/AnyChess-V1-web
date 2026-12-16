# Storage Rehearsal vc6 — livraison APK Pixel

## Artefact

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storage.rehearsal` |
| Version | `0.0.9` |
| versionCode | **6** |
| Arch | **arm64-v8a** (seul) |
| Tag | `v0.0.9-storage-rehearsal-vc6` |
| Release | [prerelease](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.9-storage-rehearsal-vc6) |
| APK | [AnyChess-Storage-Rehearsal-0.0.9-vc6.apk](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc6/AnyChess-Storage-Rehearsal-0.0.9-vc6.apk) |
| SHA-256 APK | `402ff241682c1ad46b686019176d9766aa005f35e6c9813703a98b7195f5c507` |
| Certificat SHA-256 | `20:18:EA:7F:58:52:F3:CD:D1:A0:1A:23:39:6A:E4:F1:CB:4B:BE:34:B5:09:B0:1B:A0:81:FB:7B:8B:D1:85:7F` (= vc1–vc5) |
| SHA embarqué | `1db80c095f15b48ee363afc755a273e7e2e67ec7` |
| Stockfish | `lib/arm64-v8a/libstockfish.so` |
| Vosk | `libvosk.so` + `assets/vosk/{en,fr}.model.zip` |
| Cloud | désactivé (`supabaseDisabled`, `cloudSyncDisabled`) |
| allowBackup | false |

Installation **par-dessus vc5** — **aucune désinstallation**.

## Contenu vs vc5

Diff `c6badb4` (vc5) → `1db80c0` (bump vc6) :

| Zone | Contenu |
| --- | --- |
| Backup create | Route `createPersonalBackup` via `workspaceBackup` / `RecoveryPort` (évite `consumer_suspended` sur port publié) |
| Backup restore | Restore rename-only + openings à la create ; diagnostics échec enrichis |
| Fiabilisation | Getter `port.db` (anti `sqlite_handle_expired`) ; barrières durables non sticky ; `lastVerify` vs `liveLocks` ; console statut granulaire |
| Round-trip | Preuves Node `.anychess` + restaurations successives ; Maestro E `rehearsal-personal-anychess` |
| versionCode | `5` → `6` (+ tests / nom APK CI) |

**Aucune** modification Stable / Preview / Storage Lab / activation SQLite production / lot 03 / Supabase.

## Vérifications build

- `apksigner verify` : OK (v2)
- `aapt dump badging` : package + versionCode 6 + `native-code: 'arm64-v8a'`
- Certificat identique vc1–vc5
- Natives Stockfish + Vosk présentes ; ABI unique arm64-v8a
- Bundle : `createPersonalBackup`, `workspaceBackup`, `sqlite_handle_expired` présents

## Protocole Pixel

Voir [lot02c-product-rehearsal-vc6-pixel-protocol.md](./lot02c-product-rehearsal-vc6-pixel-protocol.md).

## Verdict

APK vc6 publiée (prerelease). **NO GO Pixel** : création Mes sauvegardes → `[admission/unknown] local_storage`. Correctifs applicatifs dans **vc7** ([lot02c-product-rehearsal-vc7.md](./lot02c-product-rehearsal-vc7.md)). Maestro complet = jalon de stabilisation, pas bloquant pour la recette Pixel intermédiaire. Activation interdite. PR #233 reste brouillon.
