# 02C · Storage Rehearsal vc2 — livraison APK

Correctif du premier démarrage Android (`marker_missing` sur vc1). Mise à jour in-place sur `com.anychess.storage.rehearsal` (même signature). Aucune désinstallation demandée.

Détail technique : [lot02c-product-rehearsal-vc2-boot-fix.md](lot02c-product-rehearsal-vc2-boot-fix.md) · Protocole Pixel : [lot02c-product-rehearsal-pixel-protocol.md](lot02c-product-rehearsal-pixel-protocol.md) (installer vc2 par-dessus vc1).

## Artefact

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storage.rehearsal` |
| Version | `0.0.9` |
| versionCode | `2` |
| Architecture | arm64-v8a |
| Fichier | `AnyChess-Storage-Rehearsal-0.0.9-vc2.apk` |
| SHA-256 APK | `56f678a3cad26cbdd3cde4f0a439ab476cc2e3471a28e833c0ccce81583e5746` |
| Certificat SHA-256 | `20:18:EA:7F:58:52:F3:CD:D1:A0:1A:23:39:6A:E4:F1:CB:4B:BE:34:B5:09:B0:1B:A0:81:FB:7B:8B:D1:85:7F` |
| Git SHA embarqué | `7985f558e9c19f649df57c05c73897a2aa96f12c` |
| Départ branche | `73d573d42d5aa80946211cb46d6997cc17078f54` |
| Tag | `v0.0.9-storage-rehearsal-vc2` |
| Release | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.9-storage-rehearsal-vc2 |
| Téléchargement | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc2/AnyChess-Storage-Rehearsal-0.0.9-vc2.apk |
| PR | [#233](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/233) (brouillon) |
| Build | local `assembleRelease` profil `rehearsal` |

## Tests

| Contrôle | Résultat |
| --- | --- |
| `tsc --noEmit` | OK |
| `rehearsalBootVc2` | 10/10 |
| `test:game-library-sqlite` | 130/130 |
| coordination / score / prefs | 107/107 |
| `test:storage-lab` | 92/92 |
| Metro rehearsal | OK, sans host produit |
| Metro principal | OK |

## Verdict

- Construction APK isolée vc2 : **réalisée** (signature = vc1).  
- Validation physique Android : **en attente de Florian**.  
- Activation réelle : **interdite**.  
- Lot 02C : **ouvert**.
