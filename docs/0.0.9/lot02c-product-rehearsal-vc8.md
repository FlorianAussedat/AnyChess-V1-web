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
| Certificat | identique vc1–vc7 |
| Cloud | désactivé |
| allowBackup | false |
| Debuggable | **non** |

Installation **par-dessus vc7** — **aucune désinstallation**.

SHA APK, SHA embarqué et URL de téléchargement : renseignés après signature (voir protocole Pixel).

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

- Tests Node ciblés (round-trip publié, cas 1001 muté, pagination dossiers, classification)
- `pnpm typecheck`
- Signature / package / versionCode / SHA embarqué après build
