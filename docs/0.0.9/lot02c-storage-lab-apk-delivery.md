# Storage Lab · Rapport de livraison APK

## Identité

| Champ | Valeur |
| --- | --- |
| PR | [#231](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/231) (brouillon) |
| Package | `com.anychess.storagelab` |
| versionCode | `4` (vc1=1 … vc3=3 — même signature, maj in-place) |
| versionName | `0.0.8` |
| ABI | `arm64-v8a` (Pixel 8 Pro) |
| SHA Git embarqué | `bdf53bed1de582c96cfdb3e543809f3eeade05d4` |
| Fichier | `AnyChess-StorageLab-arm64-v8a-vc4.apk` |
| SHA-256 APK | `26c4aba6c69ae27d46bd615a8f858c1a4c3b64942598b64313e2033696771da6` |
| Signature | CN=AnyChess Storage Lab · cert `ea287e0c…6f07` (identique vc1/vc2/vc3) |
| Tag prérelease | [`storage-lab-vc4`](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/storage-lab-vc4) |
| Lien APK direct | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/storage-lab-vc4/AnyChess-StorageLab-arm64-v8a-vc4.apk |
| Cause / preuve | [lot02c-storage-lab-vc4-unreadable.md](lot02c-storage-lab-vc4-unreadable.md) |

## Autonomie vérifiée (hors Pixel)

- Entrée JS dédiée pinnée (`storageLab/entry.js`) — validée sur Pixel dès vc3
- Bundle Hermes ~5,2 Mo avec `expo-crypto` / `digestStringAsync` / `sha256Expo`
- `expo-router/entry` absent du bundle lab
- Signature lab dédiée ; versionCode app=8 / preview=30 **inchangés**

## Correctif vc4

- SHA-256 via Expo Crypto sous Hermes (cause `unreadable` démontrée)
- Diagnostics lab enrichis + bouton environnement Android
- Matrice : corrupt strict, runs par taille, reopen handle, integrity recalculée

## Limite d’environnement

**Aucun test d’exécution Android** ici (pas de `/dev/kvm`). La validation runtime reste à faire sur Pixel (mise à jour vc4 sans désinstall).

## Hors scope

#230 et #231 non fusionnées · pas d’activation migration réelle · pas de Supabase · pas de lot 03 · pas de versionCode produit modifié.
