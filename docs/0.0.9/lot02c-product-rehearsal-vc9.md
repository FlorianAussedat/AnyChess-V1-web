# Storage Rehearsal vc9 — provenance de livraison

APK expérimentale isolée. **Aucune** fusion, **aucune** activation SQLite production, **aucune** migration des données réelles, **aucune** suppression de données.

vc9 ne change pas le moteur SQLite. Elle reprend le correctif d’export paginé vc8 et rend l’identité du binaire **observable** sur la console, après le retour Pixel vc8 où le SHA affiché était encore celui de vc7.

RCA : [lot02c-product-rehearsal-vc8-delivery-rca.md](./lot02c-product-rehearsal-vc8-delivery-rca.md).

## Artefact

Les empreintes exactes sont écrites après vérification de l’APK **retéléchargée** depuis GitHub. Voir le protocole Pixel.

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storage.rehearsal` |
| Version | `0.0.9` |
| versionCode | **9** |
| Arch | **arm64-v8a** |
| Certificat | identique vc1–vc8 |
| Cloud | désactivé |
| allowBackup | false |
| Debuggable | **non** |

Installation **par-dessus** l’existant — **aucune désinstallation**.

## Contenu vs vc8

| Zone | Contenu |
| --- | --- |
| Export backup | inchangé : pages SQL + digest PGN |
| Console | versionCode natif, SHA natif, SHA JS, SHA bundle Hermes, origine du bundle |
| Publication | `verify-rehearsal-apk.mjs` refuse une APK dont le SHA, le bundle ou le versionCode divergent |

## Interdits

Pas de wipe, pas de désinstallation, pas de fusion, pas d’activation SQLite.
