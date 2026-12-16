# Storage Rehearsal vc9 — provenance de livraison

APK expérimentale isolée. **Aucune** fusion, **aucune** activation SQLite production, **aucune** migration des données réelles, **aucune** suppression de données.

vc9 ne change pas le moteur SQLite. Elle reprend le correctif d’export paginé vc8 et rend l’identité du binaire **observable** sur la console, après le retour Pixel vc8 où le SHA affiché était encore celui de vc7.

RCA : [lot02c-product-rehearsal-vc8-delivery-rca.md](./lot02c-product-rehearsal-vc8-delivery-rca.md).

## Artefact

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storage.rehearsal` |
| Version | `0.0.9` |
| versionCode | **9** |
| Arch | **arm64-v8a** |
| Tag | `v0.0.9-storage-rehearsal-vc9` |
| SHA-256 APK (build local, avant publication) | `034161f7da0d529d54b85554ca4a19086bbbe2d6d7eab1d0df8c310060ca7f99` |
| SHA embarqué | `6b91eb45ce8b54782c3cca2fcb7302aa432c3fb7` |
| SHA-256 bundle Hermes | `1da3ba8cab1f67a06649c34e12493480d5e2e36df41814dad06dc7dbfcdf7e1f` |
| Certificat | `20:18:EA:7F:…:85:7F` identique vc1–vc8 |
| Cloud | désactivé |
| allowBackup | false |
| Debuggable | **non** |

La publication n’est close qu’après retéléchargement GitHub et nouveau passage de `verify-rehearsal-apk.mjs`.

Installation **par-dessus** l’existant — **aucune désinstallation**.

## Contenu vs vc8

| Zone | Contenu |
| --- | --- |
| Export backup | inchangé : pages SQL + digest PGN |
| Console | versionCode natif, SHA natif, SHA JS, SHA bundle Hermes, origine du bundle |
| Publication | `verify-rehearsal-apk.mjs` refuse une APK dont le SHA, le bundle ou le versionCode divergent |

## Interdits

Pas de wipe, pas de désinstallation, pas de fusion, pas d’activation SQLite.
