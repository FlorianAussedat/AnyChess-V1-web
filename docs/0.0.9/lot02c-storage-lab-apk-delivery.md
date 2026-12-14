# Storage Lab · Historique de livraison APK vc12

La [livraison vc13 et sa qualification Pixel](lot02c-storage-lab-vc13.md) sont documentées séparément.

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storagelab` |
| versionCode | `12` (vc1…vc12 — même signature, maj in-place) |
| Variante | `storagelab` · `EXPO_PUBLIC_APP_CLIENT=storagelab` |
| Architecture | arm64-v8a |
| Fichier | `AnyChess-StorageLab-arm64-v8a-vc12.apk` |
| SHA-256 APK | `d8abbf5492f9c30fd36e861add6360cdab076eb470af2c195c70c1c9694acd20` |
| Git SHA (bundle) | `3dabef8814a8af1e18f0409b27d60ad469de9651` |
| Certificat SHA-256 | `ea287e0cbe0bc45b4a543cc1e0f42a0ed6359dec78cd738f3f6a9c67cf5c6f07` |
| Tag prérelease | [`storage-lab-vc12`](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/storage-lab-vc12) |
| Lien APK direct | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/storage-lab-vc12/AnyChess-StorageLab-arm64-v8a-vc12.apk |
| Cause / preuve | [lot02c-storage-lab-vc12-instrumentation.md](lot02c-storage-lab-vc12-instrumentation.md) |
| Bench Node | [lot02c-storage-lab-vc12-node-bench.md](lot02c-storage-lab-vc12-node-bench.md) |
| Protocole Pixel | [lot02c-storage-lab-vc12-pixel-protocol.md](lot02c-storage-lab-vc12-pixel-protocol.md) |

## Historique récent

| Tag | versionCode | SHA-256 APK (abrégé) |
| --- | ---: | --- |
| storage-lab-vc12 | 12 | `d8abbf54…4acd20` |
| storage-lab-vc11 | 11 | `8bc75784…ae7497b` |
| storage-lab-vc10 | 10 | (voir tag) |

## Notes

- Même package et certificat que vc1–vc11 — installation in-place.
- Build local `assembleRelease` (pas EAS).
- #230 / #231 restent **brouillon**.
- Pas d’optimisation structurelle moteur dans vc12 — attendre mesures Pixel 1k/5k.
