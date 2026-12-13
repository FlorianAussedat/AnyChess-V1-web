# Storage Lab · Rapport de livraison APK

## Identité

| Champ | Valeur |
| --- | --- |
| PR | [#231](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/231) (brouillon) |
| Package | `com.anychess.storagelab` |
| versionCode | `6` (vc1…vc5 — même signature, maj in-place) |
| versionName | `0.0.8` |
| ABI | `arm64-v8a` (Pixel 8 Pro) |
| SHA Git embarqué | `0b030c82547bb810baa50a2c9380d5e12d48ad05` |
| Fichier | `AnyChess-StorageLab-arm64-v8a-vc6.apk` |
| SHA-256 APK | `b6552a18bab68b3d34009f07075bb0952a1e62ad51af3d013d4b0847353883ba` |
| Signature | CN=AnyChess Storage Lab · cert `ea287e0c…6f07` (identique vc1–vc5) |
| Tag prérelease | [`storage-lab-vc6`](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/storage-lab-vc6) |
| Lien APK direct | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/storage-lab-vc6/AnyChess-StorageLab-arm64-v8a-vc6.apk |
| Cause / preuve | [lot02c-storage-lab-vc6-integrity.md](lot02c-storage-lab-vc6-integrity.md) |

## Correctifs cumulés

- **vc3** : entrée JS dédiée
- **vc4** : SHA-256 expo-crypto
- **vc5** : create vs reopen workspace
- **vc6** : faux négatif `integrity_after_reopen` (`lengthOf` ≠ games)

## Validation hors Pixel

- `test:storage-lab` : 41/41
- Typecheck : OK
- Bundle : `evaluateIntegrityAfterReopen`, entry lab, expo-crypto ; pas d’`expo-router/entry`
- Certificat = vc5
- PSS : **non validé** (pas de sonde `Debug.MemoryInfo` dans cette passe)

## Limite

**Aucun test d’exécution Android** ici (pas de `/dev/kvm`).

## Hors scope

#230/#231 brouillon · pas d’activation · pas de Supabase · Stable/Preview inchangés · pas de lot 03.
