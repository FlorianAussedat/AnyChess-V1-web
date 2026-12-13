# Storage Lab · Rapport de livraison APK

## Identité

| Champ | Valeur |
| --- | --- |
| PR | [#231](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/231) (brouillon) |
| Package | `com.anychess.storagelab` |
| versionCode | `9` (vc1…vc8 — même signature, maj in-place) |
| versionName | `0.0.8` |
| ABI | `arm64-v8a` (Pixel 8 Pro) |
| SHA Git embarqué | `34fe7ec9e69efa9cdd7c75369bb6a6f23ba24583` |
| Fichier | `AnyChess-StorageLab-arm64-v8a-vc9.apk` |
| SHA-256 APK | `6b3b48df1dd2c79bb5567c3a18f7f45bf4c57a18a53439f8a674d5dbf2a41b50` |
| Signature | CN=AnyChess Storage Lab · cert `ea287e0c…6f07` (identique vc1–vc8) |
| Tag prérelease | [`storage-lab-vc9`](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/storage-lab-vc9) |
| Lien APK direct | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/storage-lab-vc9/AnyChess-StorageLab-arm64-v8a-vc9.apk |
| Cause / preuve | [lot02c-storage-lab-vc9-proofs.md](lot02c-storage-lab-vc9-proofs.md) |

## Correctifs cumulés

- **vc3–vc6** : entrée, SHA, workspace, integrity reopen
- **vc7** : tailles exactes, matrice native, PSS, UX
- **vc8** : interblocage force-stop
- **vc9** : preuves integrityAfterReopen, vérif. publiée, classification reprises, rapports

## Validation hors Pixel

- `test:storage-lab` : **64/64**
- Typecheck : OK
- Bundle : `readPublishedDigests`, `classifyForcedCloseResume`, `verifyPublishedLabMigration`
- Certificat = vc8

## Protocole de recette Pixel (final)

1. Installer vc9 **par-dessus** vc8 (202 parties + historique conservés).
2. Contrôler restauration historique à l’ouverture.
3. **Vérifier la migration publiée** → `passed`.
4. Cycle force-stop avec preuves durables si validation physique requise.
5. Exporter le rapport consolidé vc9.

## Limite

Pas de `/dev/kvm` ici.

## Hors scope

#230/#231 brouillon · pas d’activation · pas de Supabase · Stable/Preview inchangés · pas de lot 03.
