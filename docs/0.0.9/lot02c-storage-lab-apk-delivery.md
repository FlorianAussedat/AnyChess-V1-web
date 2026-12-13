# Storage Lab · Rapport de livraison APK

## Identité

| Champ | Valeur |
| --- | --- |
| PR | [#231](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/231) (brouillon) |
| Package | `com.anychess.storagelab` |
| versionCode | `8` (vc1…vc7 — même signature, maj in-place) |
| versionName | `0.0.8` |
| ABI | `arm64-v8a` (Pixel 8 Pro) |
| SHA Git embarqué | `95adea32e70225f709fb6fd0cf9956b52775290f` |
| Fichier | `AnyChess-StorageLab-arm64-v8a-vc8.apk` |
| SHA-256 APK | `1981126fef7a1d832aabffdda085ba5e5eef06bf96e5d926059448dba153b208` |
| Signature | CN=AnyChess Storage Lab · cert `ea287e0c…6f07` (identique vc1–vc7) |
| Tag prérelease | [`storage-lab-vc8`](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/storage-lab-vc8) |
| Lien APK direct | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/storage-lab-vc8/AnyChess-StorageLab-arm64-v8a-vc8.apk |
| Cause / preuve | [lot02c-storage-lab-vc8-deadlock.md](lot02c-storage-lab-vc8-deadlock.md) |

## Correctifs cumulés

- **vc3–vc6** : entrée, SHA, workspace, integrity reopen
- **vc7** : tailles exactes, matrice native, PSS, UX
- **vc8** : interblocage force-stop `point()` × transaction Expo

## Validation hors Pixel

- `test:storage-lab` : **55/55**
- Typecheck : OK
- Bundle : `createForcedClosePointHandler`, `pointIsInsideTransaction`, `diagnoseForcedCloseStall` ; pas de lecture externe inconditionnelle dans le point callback
- Certificat = vc7

## Procédure de reprise (Pixel bloqué vc7)

1. Installer vc8 par-dessus vc7 (données de recette conservées).
2. « Diagnostiquer le blocage » — ne lance pas de migration.
3. Ne pas retaper « Préparer ».
4. « Reprendre la migration » (sans reset).
5. Exporter le rapport consolidé.

## Limite

Pas de `/dev/kvm` ici — validation force-stop sur Pixel requise.

## Hors scope

#230/#231 brouillon · pas d’activation · pas de Supabase · Stable/Preview inchangés · pas de lot 03.
