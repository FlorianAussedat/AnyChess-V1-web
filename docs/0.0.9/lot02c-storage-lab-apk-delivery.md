# Storage Lab · Rapport de livraison APK

## Identité

| Champ | Valeur |
| --- | --- |
| PR | [#231](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/231) (brouillon) |
| Package | `com.anychess.storagelab` |
| versionCode | `10` (vc1…vc9 — même signature, maj in-place) |
| versionName | `0.0.8` |
| ABI | `arm64-v8a` (Pixel 8 Pro) |
| SHA Git embarqué | `048147e589f62fac459ec2f2b9d0055c5f5b6c54` |
| Fichier | `AnyChess-StorageLab-arm64-v8a-vc10.apk` |
| SHA-256 APK | `3928e4c88022fed6421e998a53ce1b373d7367cfb07543b60cd9c9aa4f8ebecf` |
| Signature | CN=AnyChess Storage Lab · cert `ea287e0c…6f07` (identique vc1–vc9) |
| Tag prérelease | [`storage-lab-vc10`](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/storage-lab-vc10) |
| Lien APK direct | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/storage-lab-vc10/AnyChess-StorageLab-arm64-v8a-vc10.apk |
| Cause / preuve | [lot02c-storage-lab-vc10-lifecycle.md](lot02c-storage-lab-vc10-lifecycle.md) |

## Correctifs cumulés

- **vc3–vc6** : entrée, SHA, workspace, integrity reopen
- **vc7** : tailles exactes, matrice native, PSS, UX
- **vc8** : interblocage force-stop
- **vc9** : preuves integrityAfterReopen, vérif. publiée, classification reprises, rapports
- **vc10** : cycle de vie SQLite (gate, close-before-delete, arm-after-init, DBs distinctes, diag)

## Validation hors Pixel

- `test:storage-lab` : **71/71**
- Typecheck : OK
- Bundle : gate + reset sans open-before-delete + prepare arm-after-reset
- Certificat = vc9

## Protocole de recette Pixel (final)

1. Installer vc10 **par-dessus** vc9 (202 parties + historique conservés).
2. Contrôler restauration historique à l’ouverture.
3. **Vérifier la migration publiée** → `passed`.
4. **Préparer** : plus de `deleteDatabaseAsync … currently open` ; attendre la bannière preuve after_commit → force-stop → Reprendre.
5. Exporter le rapport consolidé vc10.

## Limite

Pas de `/dev/kvm` ici.

## Hors scope

#230/#231 brouillon · pas d’activation · pas de Supabase · Stable/Preview inchangés · pas de lot 03.
