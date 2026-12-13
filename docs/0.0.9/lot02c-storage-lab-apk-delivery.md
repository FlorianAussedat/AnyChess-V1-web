# Storage Lab · Rapport de livraison APK

## Identité

| Champ | Valeur |
| --- | --- |
| PR | [#231](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/231) (brouillon) |
| Package | `com.anychess.storagelab` |
| versionCode | `5` (vc1…vc4 — même signature, maj in-place) |
| versionName | `0.0.8` |
| ABI | `arm64-v8a` (Pixel 8 Pro) |
| SHA Git embarqué | `cb5f786cd29d2cc0e3ddcefb91fec1b1fab50fe5` |
| Fichier | `AnyChess-StorageLab-arm64-v8a-vc5.apk` |
| SHA-256 APK | `d2dcd35e56c429d74253ada0d786504d6e5d02ca31be355536aa1d9ae22a592c` |
| Signature | CN=AnyChess Storage Lab · cert `ea287e0c…6f07` (identique vc1–vc4) |
| Tag prérelease | [`storage-lab-vc5`](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/storage-lab-vc5) |
| Lien APK direct | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/storage-lab-vc5/AnyChess-StorageLab-arm64-v8a-vc5.apk |
| Cause / preuve | [lot02c-storage-lab-vc5-workspace.md](lot02c-storage-lab-vc5-workspace.md) |

## Correctifs cumulés

- **vc3** : entrée JS dédiée (boot lab validé Pixel)
- **vc4** : SHA-256 via expo-crypto (`unreadable` résolu ; 6 vecteurs OK Pixel)
- **vc5** : create vs reopen workspace (plus de `workspace_changed` sur réouverture)

## Validation hors Pixel

- `test:storage-lab` : 37/37
- Typecheck mobile : OK
- Bundle : `createLabWorkspace` / `reopenLabWorkspace` / `expo-crypto` / entry lab ; pas d’`expo-router/entry`
- Certificat = vc4

## Limite

**Aucun test d’exécution Android** ici (pas de `/dev/kvm`). Recette Pixel requise.

## Hors scope

#230/#231 brouillon · pas d’activation · pas de Supabase · Stable/Preview inchangés · pas de lot 03.
