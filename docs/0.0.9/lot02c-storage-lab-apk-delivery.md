# Storage Lab · Rapport de livraison APK

## Identité

| Champ | Valeur |
| --- | --- |
| PR | [#231](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/231) (brouillon) |
| Package | `com.anychess.storagelab` |
| versionCode | `2` (vc1 était `1` — même signature, mise à jour in-place) |
| versionName | `0.0.8` |
| ABI | `arm64-v8a` (Pixel 8 Pro) |
| SHA Git embarqué | `78db9c8b074ed539d8a4c7294d1081c908c85f91` |
| Fichier | `AnyChess-StorageLab-arm64-v8a-vc2.apk` |
| SHA-256 APK | `4be758a6438e34801fea10d514b1ea9de37bfbfc271b522937c9020480399cbf` |
| Signature | CN=AnyChess Storage Lab · SHA-256 cert `EA:28:7E:0C:BE:0B:C4:5B:4A:54:3C:C1:E0:F4:2A:0E:D6:35:9D:EC:78:CD:73:8F:3F:6A:9C:67:CF:5C:6F:07` (identique vc1) |
| Tag prérelease | [`storage-lab-vc2`](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/storage-lab-vc2) |
| Lien APK direct | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/storage-lab-vc2/AnyChess-StorageLab-arm64-v8a-vc2.apk |
| Correctif boot | [lot02c-storage-lab-vc2-boot-fix.md](lot02c-storage-lab-vc2-boot-fix.md) |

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
