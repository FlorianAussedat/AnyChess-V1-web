# Storage Lab · Rapport de livraison APK

## Identité

| Champ | Valeur |
| --- | --- |
| PR | [#231](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/231) (brouillon) |
| Package | `com.anychess.storagelab` |
| versionCode | `11` (vc1…vc10 — même signature, maj in-place) |
| versionName | `0.0.8` |
| ABI | `arm64-v8a` (Pixel 8 Pro) |
| SHA Git embarqué | `c61de60c46a4e6a104e002489874ff2bb1bc883f` |
| Fichier | `AnyChess-StorageLab-arm64-v8a-vc11.apk` |
| SHA-256 APK | `8bc757849bf9c01c6528d5b48e16af82d615e5b88bfa7730db4ff49ffae7497b` |
| Signature | CN=AnyChess Storage Lab · cert `ea287e0c…6f07` (identique vc1–vc10) |
| Tag prérelease | [`storage-lab-vc11`](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/storage-lab-vc11) |
| Lien APK direct | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/storage-lab-vc11/AnyChess-StorageLab-arm64-v8a-vc11.apk |
| Cause / preuve | [lot02c-storage-lab-vc11-reopen.md](lot02c-storage-lab-vc11-reopen.md) |

## Correctifs cumulés

- **vc3–vc6** : entrée, SHA, workspace, integrity reopen
- **vc7** : tailles exactes, matrice native, PSS, UX
- **vc8** : interblocage force-stop
- **vc9** : preuves integrityAfterReopen, vérif. publiée, classification reprises
- **vc10** : cycle de vie reset (gate, close-before-delete, arm-after-init)
- **vc11** : double fermeture à la reprise / reopen synchronisé

## Validation hors Pixel

- `test:storage-lab` : **79/79**
- Typecheck : OK
- Certificat = vc10

## Protocole Pixel (vc11)

1. Installer vc11 **par-dessus** vc10 — conserver l’opération armée (preuve cursor=100).
2. **Ne pas** recliquer Préparer.
3. **Reprendre** → 202 parties, integrity ok.
4. Exporter le rapport consolidé vc11.

## Limite

Pas de `/dev/kvm` ici.

## Hors scope

#230/#231 brouillon · pas d’activation · pas de Supabase · Stable/Preview inchangés · pas de lot 03.
