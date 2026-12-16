# Storage Rehearsal vc11 — récupération restore_pending vc10

APK expérimentale isolée. **Aucune** fusion, **aucune** activation SQLite production, **aucune** migration des données réelles, **aucune** suppression de données.

Priorité : récupérer l’installation vc10 actuellement bloquée en `restore_pending`, par-dessus l’app existante.

Correction restauration : [lot02c-product-restore-correction.md](./lot02c-product-restore-correction.md).

## Artefact

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storage.rehearsal` |
| Version | `0.0.9` |
| versionCode | **11** |
| Arch | **arm64-v8a** |
| Tag | `v0.0.9-storage-rehearsal-vc11` |
| SHA-256 APK | `6686f0b6c62c21c1f8a08117bddca2b7313d71f238cf0debfb2ca3779aa8ced2` |
| SHA embarqué | `c954aa3a604db928238ed7bb62fb4c6f061c5115` |
| SHA-256 bundle Hermes | `63efa3bccccc07ac384445d7abb79188b2b84c8f22ef91eeea40f66c768c55a6` |
| Certificat | `20:18:EA:7F:…:85:7F` identique vc1–vc10 |
| Cloud | désactivé |
| allowBackup | false |
| Debuggable | **non** |

APK GitHub à retélécharger après publication : même SHA-256, `verify-rehearsal-apk.mjs` OK.

Installation **par-dessus** vc10 — **aucune désinstallation**, **aucun effacement**.

## Contenu vs vc10

| Zone | Contenu |
| --- | --- |
| Restauration | projection live partagée avec l’export ; reprise de `restore_intent` au démarrage |
| Copie d’échec | aucune affirmation de conservation ou de restauration sans preuve |
| Identité | lue et affichée même si l’attachement stockage n’a pas fini ou a échoué |
| Barrière | raison, détail `workspace_restore`, libellé, récupérable, phase et curseur |
| Transfert | acquis vc10 conservés : create relu, SAF relu, partage fichier, statuts distincts |
| Publication | gate versionCode 11 + chaînes barrière / récupération ; les chaînes accentuées sont cherchées aussi en UTF-16LE |

Le SHA embarqué est celui du commit de code `c954aa3`. Un commit de documentation ultérieur ne change pas l’identité de l’APK.

## Interdits

Pas de wipe, pas de désinstallation, pas de fusion, pas d’activation SQLite, pas de reset automatique.
