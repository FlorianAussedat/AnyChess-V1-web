# Storage Rehearsal vc10 — création, export SAF, partage fichier

APK expérimentale isolée. **Aucune** fusion, **aucune** activation SQLite production, **aucune** migration des données réelles, **aucune** suppression de données.

vc10 ne change pas le moteur SQLite. Elle reprend l’export paginé vc8/vc9 et corrige le transfert après le retour Pixel vc9 : création OK, partage texte du nom, Drive vide.

RCA : [lot02c-product-rehearsal-vc9-transfer-rca.md](./lot02c-product-rehearsal-vc9-transfer-rca.md).

## Artefact

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storage.rehearsal` |
| Version | `0.0.9` |
| versionCode | **10** |
| Arch | **arm64-v8a** |
| Tag | `v0.0.9-storage-rehearsal-vc10` |
| SHA-256 APK | `7a90538e025f2c687eb21b9dd95373089c7ced8d8eafe948fa81b2e3b9ec4291` |
| SHA embarqué | `6e587308e503809bc928bcff43bd73cf51256fbf` |
| SHA-256 bundle Hermes | `3bda974ea765d50ff258a5e2e47d009635958bbafb6a38265f907f999ec4969f` |
| Certificat | `20:18:EA:7F:…:85:7F` identique vc1–vc9 |
| Cloud | désactivé |
| allowBackup | false |
| Debuggable | **non** |

APK GitHub retéléchargée : même SHA-256, `verify-rehearsal-apk.mjs` OK.

Installation **par-dessus** l’existant — **aucune désinstallation**.

## Contenu vs vc9

| Zone | Contenu |
| --- | --- |
| Export SQLite | inchangé : pages SQL + digest PGN |
| Create interne | écriture + relecture + `decodeAndValidateBackup` |
| Export SAF | `saved` seulement après relecture identique |
| Partage Android | `expo-sharing` de l’URI fichier, plus RN `Share` texte |
| Statut | `create:` / `export:` / `share:` / `transfer:saved\|shared-file` — plus `transfer:ok` |
| i18n | `{count}` `{size}` `{when}` `{filename}` interpolés |
| Publication | gate versionCode 10 + chaînes `personal-backup-file-share` / `create_artifact_integrity` |

## Interdits

Pas de wipe, pas de désinstallation, pas de fusion, pas d’activation SQLite.
