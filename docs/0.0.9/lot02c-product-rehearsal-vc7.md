# Storage Rehearsal vc7 — livraison APK Pixel intermédiaire

APK expérimentale isolée. **Aucune** fusion, **aucune** activation SQLite production, **aucune** migration des données réelles.

## Artefact

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storage.rehearsal` |
| Version | `0.0.9` |
| versionCode | **7** |
| Arch | **arm64-v8a** (seul) |
| Tag | `v0.0.9-storage-rehearsal-vc7` |
| Release | [prerelease](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.9-storage-rehearsal-vc7) |
| APK | [AnyChess-Storage-Rehearsal-0.0.9-vc7.apk](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc7/AnyChess-Storage-Rehearsal-0.0.9-vc7.apk) |
| SHA-256 APK | `a62a60580fe1618cc59327b5261c71e633dc64e37c62ed0d8df3e930f693d7cb` |
| Certificat SHA-256 | `20:18:EA:7F:58:52:F3:CD:D1:A0:1A:23:39:6A:E4:F1:CB:4B:BE:34:B5:09:B0:1B:A0:81:FB:7B:8B:D1:85:7F` (= vc1–vc6) |
| SHA embarqué | `78fd1dfd69881b86c850498b8efe093a1d99e010` |
| Cloud | désactivé (`supabaseDisabled`, `cloudSyncDisabled`) |
| allowBackup | false |
| Debuggable | **non** (livraison Pixel ; `REHEARSAL_CI_DEBUGGABLE` réservé à l’émulateur CI) |

Installation **par-dessus vc6** — **aucune désinstallation**.

## Contenu vs vc6

Diff `1db80c0` / `1bdeb92` (vc6) → tête actuelle :

| Zone | Contenu |
| --- | --- |
| Diagnostic create | `cloudStep` ne masque plus `consumer_suspended` en `local_storage` ; `CloudOperationError` conserve `cause` |
| Fallback admission | `createPersonalBackup` / `restorePersonalBackup` lisent la chaîne `cause`, plus la comparaison exacte du message |
| Écran Sauvegardes | `refresh({ retainError: true })` ; inventaire soft si admission suspendue ; preuve create (`sauvegardes-create-ok`) **avant** transfert Android |
| Artifact create | écriture locale `anychess-last-create.anychess` (preuve create ≠ transfert SAF/Share ≠ restore) |
| Types | annotations de retour `createPersonalBackup` / `workspaceBackup` (cycle TS) |
| versionCode | `6` → `7` |

Maestro A–E et l’outillage de diagnostic **restent**. Leur succès complet **n’est plus** un prérequis de cette livraison intermédiaire.

## Preuves / hypothèses / restant

Voir le protocole Pixel : [lot02c-product-rehearsal-vc7-pixel-protocol.md](./lot02c-product-rehearsal-vc7-pixel-protocol.md).  
RCA vc6 : [lot02c-product-rehearsal-vc6-local-storage-rca.md](./lot02c-product-rehearsal-vc6-local-storage-rca.md).

## Vérifications build

- `apksigner verify` : OK
- `aapt dump badging` : package + versionCode **7** + `native-code: 'arm64-v8a'`
- Certificat identique vc1–vc6
- Natives Stockfish + Vosk ; ABI unique arm64-v8a
- Non debuggable
- Bundle : `createPersonalBackup`, `isPreservedLocalDomainError`, `sauvegardes-create-ok`
- `assets/anychess-git-sha.txt` = `78fd1dfd69881b86c850498b8efe093a1d99e010`

## Verdict

vc7 livrée pour recette Pixel rapide. Maestro complet réservé aux jalons de stabilisation.
