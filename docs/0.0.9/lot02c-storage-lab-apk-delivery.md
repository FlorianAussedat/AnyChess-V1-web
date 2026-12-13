# Storage Lab · Rapport de livraison APK

## Identité

| Champ | Valeur |
| --- | --- |
| PR | [#231](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/231) (brouillon) |
| Package | `com.anychess.storagelab` |
| versionCode | `7` (vc1…vc6 — même signature, maj in-place) |
| versionName | `0.0.8` |
| ABI | `arm64-v8a` (Pixel 8 Pro) |
| SHA Git embarqué | `343eed9f1eb85f332a5df3f6a9dde9d32cca2aa3` |
| Fichier | `AnyChess-StorageLab-arm64-v8a-vc7.apk` |
| SHA-256 APK | `14c510cdf82a2f7553710f341c30b9695bf72135bcfee6828413e771918f70f7` |
| Signature | CN=AnyChess Storage Lab · cert `ea287e0c…6f07` (identique vc1–vc6) |
| Tag prérelease | [`storage-lab-vc7`](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/storage-lab-vc7) |
| Lien APK direct | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/storage-lab-vc7/AnyChess-StorageLab-arm64-v8a-vc7.apk |
| Cause / preuve | [lot02c-storage-lab-vc7-finalisation.md](lot02c-storage-lab-vc7-finalisation.md) |

## Correctifs cumulés

- **vc3** : entrée JS dédiée
- **vc4** : SHA-256 expo-crypto
- **vc5** : create vs reopen workspace
- **vc6** : faux négatif `integrity_after_reopen` (`lengthOf` ≠ games)
- **vc7** : tailles exactes, rapport force-stop, matrice native, sonde PSS/disque, UX recette

## Validation hors Pixel

- `test:storage-lab` : 49/49
- Typecheck : OK
- Bundle : `StorageLabMemory`, `resolveExactMatrixSizes`, entry lab ; pas d’`expo-router/entry` ; pas de remap silencieux ≥1000
- Certificat = vc6
- PSS : module natif embarqué — **pic observé uniquement** (pas un max absolu garanti) ; à exercer sur Pixel

## Procédure de recette finale (Pixel)

1. Installer l’APK vc7 (même package / certificat → maj in-place depuis vc6).
2. Vérifier l’environnement Android.
3. Smoke : taille **100** — matrice automatisée ; contrôler volume réellement testé = 100.
4. Force-stop : Préparer → force-stop système → Reprendre ; exporter le rapport consolidé ; vérifier sameOp / curseur / digests / noDup.
5. Gros volumes (1k / 10k / 50k) : confirmation + préflight ; ne lancer que si disque/PSS OK.
6. Distinguer interruptions physiques vs `disk_full` simulé.

## Limite

**Aucun test d’exécution Android** ici (pas de `/dev/kvm`).

## Hors scope

#230/#231 brouillon · pas d’activation · pas de Supabase · Stable/Preview inchangés · pas de lot 03.
