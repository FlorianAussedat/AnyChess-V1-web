# Storage Rehearsal vc4 — livraison APK

## Artefact

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storage.rehearsal` |
| Version | `0.0.9` |
| versionCode | **4** |
| Arch | arm64-v8a |
| Tag | `v0.0.9-storage-rehearsal-vc4` |
| APK | [AnyChess-Storage-Rehearsal-0.0.9-vc4.apk](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc4/AnyChess-Storage-Rehearsal-0.0.9-vc4.apk) |
| SHA-256 APK | `f4417c178aca3f2a5cf1b90b92b6229310095154665b937c1a5a3a584818a8c5` |
| Certificat SHA-256 | `20:18:EA:7F:58:52:F3:CD:D1:A0:1A:23:39:6A:E4:F1:CB:4B:BE:34:B5:09:B0:1B:A0:81:FB:7B:8B:D1:85:7F` (= vc1–vc3) |
| SHA embarqué | `a5917933df4cf449cd04959d973f1a326762d1d2` |

Installation **par-dessus vc3** — aucune désinstallation.

## Cause / correctif

Voir [lot02c-product-rehearsal-vc4-boot-fix.md](./lot02c-product-rehearsal-vc4-boot-fix.md).

## Tests

- Deadlock repro (hang) + unwrap completion
- vc2/vc3/vc4 recovery suites
- tsc · sqlite 149 · lab 92 · startup/prefs/variants · Metro rehearsal

## Verdict

APK vc4 réalisée. Validation physique en attente. Activation interdite. 02C ouvert.
