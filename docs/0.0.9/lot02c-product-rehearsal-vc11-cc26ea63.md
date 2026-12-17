# Storage Rehearsal vc11 — build `cc26ea63` (nouvelle clé)

APK expérimentale isolée pour la validation Pixel. **Aucune** fusion, **aucune** activation SQLite production, **aucune** migration des données réelles.

Nouvelle clé de signature Rehearsal : l’ancienne installation doit être **désinstallée** puis réinstallée. Les données Rehearsal concernées sont exclusivement fictives.

## Artefact

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storage.rehearsal` |
| Version | `0.0.9` |
| versionCode | **11** |
| Arch | **arm64-v8a** |
| Tag | `v0.0.9-storage-rehearsal-vc11-cc26ea63` |
| APK | [téléchargement direct](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc11-cc26ea63/AnyChess-Storage-Rehearsal-0.0.9-vc11.apk) |
| SHA embarqué | `cc26ea63534d1aa177ac161912ac29f505b1e552` |
| SHA-256 APK | `d2b6e94b5d3fb12bbf141f4a734e44003a6c7b89a161c6f2537664a48ae1d3b0` |
| SHA-256 bundle Hermes | `0df89a57d9ab69f081518c9eb621264a42d913bb21a8d65617ef290ea0b530ea` |
| Certificat SHA-256 | `F2:64:A3:FE:D2:0A:8E:43:0A:DD:2D:0A:49:2B:6E:75:F2:A9:27:27:B4:59:66:36:66:C1:60:CD:D4:FF:CC:80` |
| Cloud | désactivé |
| Debuggable | **non** |

`verify-rehearsal-apk.mjs` : OK (package, versionCode 11, ABI arm64-v8a, certificat, SHA embarqué).

## Installation Pixel

1. Désinstaller l’ancienne AnyChess Storage Rehearsal (signature précédente `20:18:EA:7F:…:85:7F`).
2. Installer cette APK.
3. Vérifier l’identité : versionCode **11**, SHA natif / JS `cc26ea63534d1aa177ac161912ac29f505b1e552`, bundle `0df89a57…`.

## Interdits

Pas de fusion, pas d’activation SQLite production, pas de modification Preview, pas de reset des clients Stable / Preview / Dev / Storage Lab.
