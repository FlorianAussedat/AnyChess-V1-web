# Storage Rehearsal vc5 — livraison APK Pixel

## Artefact

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storage.rehearsal` |
| Version | `0.0.9` |
| versionCode | **5** |
| Arch | **arm64-v8a** (seul) |
| Tag | `v0.0.9-storage-rehearsal-vc5` |
| Release | [prerelease](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.9-storage-rehearsal-vc5) |
| APK | [AnyChess-Storage-Rehearsal-0.0.9-vc5.apk](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc5/AnyChess-Storage-Rehearsal-0.0.9-vc5.apk) |
| SHA-256 APK | `e59780c6a829f10745b3f0d4505b65b326e4c1c7eff7dce019cd39c245f840d7` |
| Certificat SHA-256 | `20:18:EA:7F:58:52:F3:CD:D1:A0:1A:23:39:6A:E4:F1:CB:4B:BE:34:B5:09:B0:1B:A0:81:FB:7B:8B:D1:85:7F` (= vc1–vc4) |
| SHA embarqué | `c6badb4b4b96d3fb4f09af1073ba5d776d47e90f` |
| Stockfish | `lib/arm64-v8a/libstockfish.so` |
| Vosk | `libvosk.so` + `assets/vosk/{en,fr}.model.zip` |
| Cloud | désactivé (`supabaseDisabled`, `cloudSyncDisabled`) |
| allowBackup | false |

Installation **par-dessus vc4** — **aucune désinstallation**.

## Alignement avec la CI A–E (`72c91d3`)

Diff `72c91d3` → `c6badb4` (build vc5) :

| Zone | Contenu |
| --- | --- |
| Docs / evidence | Preuves A–E `rehearsal-ci-72c91d3-evidence/`, rapport CI |
| versionCode | `4` → `5` (+ tests / nom APK CI) |
| Rapport recette | Export/partage consolidé (`exportRehearsalReport`, bouton console) |
| TRIGGER / workflow | Alignement nom APK vc5 |

**Aucune** modification Stable / Preview / Storage Lab / activation SQLite production / lot 03 / Supabase.

## Vérifications build

- `apksigner verify` : OK (v2)
- `aapt dump badging` : package + versionCode 5 + `native-code: 'arm64-v8a'`
- Certificat identique vc1–vc4
- Natives Stockfish + Vosk présentes ; ABI unique arm64-v8a

## Protocole Pixel

Voir [lot02c-product-rehearsal-vc5-pixel-protocol.md](./lot02c-product-rehearsal-vc5-pixel-protocol.md).

## Verdict

APK vc5 publiée (prerelease). Recette Pixel à exécuter. Activation interdite. PR #233 reste brouillon.
