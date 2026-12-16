# Storage Rehearsal vc8 — livraison APK Pixel intermédiaire

APK expérimentale isolée. **Aucune** fusion, **aucune** activation SQLite production, **aucune** migration des données réelles, **aucune** suppression de données.

## Artefact

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storage.rehearsal` |
| Version | `0.0.9` |
| versionCode | **8** |
| Arch | **arm64-v8a** (seul) |
| Tag | `v0.0.9-storage-rehearsal-vc8` |
| Release | [prerelease](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.9-storage-rehearsal-vc8) |
| APK | [AnyChess-Storage-Rehearsal-0.0.9-vc8.apk](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc8/AnyChess-Storage-Rehearsal-0.0.9-vc8.apk) |
| SHA-256 APK | `daf6ead1f5364fd5a08590cb7b9dbf9fdef0383e413b947be8a05789b8663e63` |
| Certificat SHA-256 | `20:18:EA:7F:58:52:F3:CD:D1:A0:1A:23:39:6A:E4:F1:CB:4B:BE:34:B5:09:B0:1B:A0:81:FB:7B:8B:D1:85:7F` (= vc1–vc7) |
| SHA embarqué | `3fdb770cec2c3e60a596c7003fee56b36e28eac4` |
| Cloud | désactivé |
| allowBackup | false |
| Debuggable | **non** |

Installation **par-dessus vc7** — **aucune désinstallation**.

## Contenu vs vc7

RCA : [lot02c-product-rehearsal-vc7-library-page-rca.md](./lot02c-product-rehearsal-vc7-library-page-rca.md).

| Zone | Contenu |
| --- | --- |
| Export backup muté | collecte paginée + `getGame` (digest PGN), plus `store.snapshot()` |
| Budget UI | `library_page_required` toujours actif pour `getSnapshot()` |
| Inventaire Sauvegardes | compteurs SQL, pas snapshot complet |
| Diagnostic | `library_page_required` classé `collect`, plus `unknown/unknown` |
| versionCode | `7` → `8` |

Maestro A–E **n’est pas** un prérequis de cette livraison.

## Vérifications avant Pixel

- Tests Node ciblés (round-trip publié, cas 1001 muté, pagination dossiers, classification) : verts
- `pnpm typecheck` : vert
- `apksigner verify` : OK
- `aapt dump badging` : package + versionCode **8** + `native-code: 'arm64-v8a'`
- Certificat identique vc1–vc7
- Non debuggable ; `allowBackup` false
- Bundle : `exportLiveLibrary`, `library_page_required`, `sauvegardes-create-ok`
- `assets/anychess-git-sha.txt` = `3fdb770cec2c3e60a596c7003fee56b36e28eac4`

## Verdict

vc8 livrée pour recette Pixel rapide. Maestro complet réservé aux jalons de stabilisation.
