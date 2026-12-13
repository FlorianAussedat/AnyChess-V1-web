# Storage Lab · Rapport de livraison APK

## Identité

| Champ | Valeur |
| --- | --- |
| PR | [#231](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/231) (brouillon) |
| Package | `com.anychess.storagelab` |
| versionCode | `4` (vc1=1 … vc3=3 — même signature, maj in-place) |
| versionName | `0.0.8` |
| ABI | `arm64-v8a` (Pixel 8 Pro) |
| SHA Git embarqué | `d77da59eefd7515162a09ed59a70be1c641b827e` |
| Fichier | `AnyChess-StorageLab-arm64-v8a-vc4.apk` |
| SHA-256 APK | `24ae34deb4fc7d8a67c3ee96de865c08789d856d3d3488b4f3af49da6ac9c3f4` |
| Signature | CN=AnyChess Storage Lab · cert `EA:28:7E:…:6F:07` (identique vc1/vc2) |
| Tag prérelease | [`storage-lab-vc3`](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/storage-lab-vc3) |
| Lien APK direct | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/storage-lab-vc3/AnyChess-StorageLab-arm64-v8a-vc3.apk |
| Cause / preuve | [lot02c-storage-lab-vc3-root-cause.md](lot02c-storage-lab-vc3-root-cause.md) |

## Autonomie vérifiée (hors Pixel)

- Bundle JS embarqué : `assets/index.android.bundle` (~8,5 Mo Hermes)
- Natif Expo SQLite : `lib/arm64-v8a/libexpo-sqlite.so` présent
- Pas d’URL produit Supabase dans le bundle (Metro storagelab purge `EXPO_PUBLIC_SUPABASE_*`)
- Boot Storage Lab court-circuite cloud / splash / migrations utilisateur
- Signature indépendante de Stable et Preview (keystore lab dédié)
- versionCode app=8 / preview=30 **inchangés**

## Pré-build corrigé dans cette passe

- Reprise force-stop via AsyncStorage durable (`forcedClose.ts`)
- Affichage SHA git + package + versionCode
- Disque libre natif (`expo-file-system/legacy`) distinct de l’injection disk_full
- Digests manifeste source/target après publication
- PSS Android : **unavailable** — recette mémoire **non validée**
- Metro : n’injecte plus Supabase pour `storagelab`

## Tests exécutés ici

| Contrôle | Résultat |
| --- | --- |
| `npm run test:storage-lab` | 16/16 |
| `tsc --noEmit` | OK |
| Inspection APK (package, vc, signature, ABI, bundle, sqlite.so) | OK |
| Recette Pixel | **à faire sur téléphone** |

## Recette courte (téléphone)

Voir [lot02c-storage-lab-checklist.md](lot02c-storage-lab-checklist.md) et `RECETTE-PIXEL.md` joint à la prérelease.

## Limites

#230 et #231 non fusionnées · pas d’activation migration réelle · pas de Supabase · pas de lot 03 · pas de versionCode produit modifié.
