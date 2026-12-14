# Storage Rehearsal vc3 — livraison APK

## Artefact

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storage.rehearsal` |
| Version | `0.0.9` |
| versionCode | **3** |
| Arch | arm64-v8a |
| Tag | `v0.0.9-storage-rehearsal-vc3` |
| APK | [AnyChess-Storage-Rehearsal-0.0.9-vc3.apk](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc3/AnyChess-Storage-Rehearsal-0.0.9-vc3.apk) |
| SHA-256 APK | `3fc012dd6f4ef4db9cbbad88e6faec85ca377f7cb2503a9692a936a0b5024429` |
| Certificat SHA-256 | `20:18:EA:7F:58:52:F3:CD:D1:A0:1A:23:39:6A:E4:F1:CB:4B:BE:34:B5:09:B0:1B:A0:81:FB:7B:8B:D1:85:7F` (= vc1 / vc2) |
| SHA embarqué | `a60357bbdd4ba1041ad00f96a59d1566c334204a` |
| Tip docs | voir commit de livraison |

## Cause / correctif

Voir [lot02c-product-rehearsal-vc3-boot-fix.md](./lot02c-product-rehearsal-vc3-boot-fix.md).

Installation **par-dessus vc2** — aucune désinstallation, aucun reset.

## Tests automatisés

- `tsc --noEmit` OK
- `rehearsalBootVc3` 13/13 (Pixel exact → recovery ; corrupt/unknown block ; Stable/Preview strict)
- `rehearsalBootVc2` 10/10
- `test:game-library-sqlite` 143
- `test:storage-lab` 92
- startup / guest / score / prefs / variants OK
- Metro Android rehearsal + development OK

## Verdict

APK vc3 réalisée. Validation physique en attente de Florian. Activation interdite. Lot 02C ouvert.
