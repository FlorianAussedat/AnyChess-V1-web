# Workflow AnyChess — Dev technique / Preview tests manuels

## Règle

| Canal | Package | Usage | Signature |
| --- | --- | --- | --- |
| **Dev** | `com.anychess.dev` | Développement technique (Metro, hot reload, debugging) | Debug Expo `FA:C6:17…` |
| **Preview** | `com.anychess.preview` | **Seule source** des tests manuels Pixel (y compris hors ligne) | Certificat EAS Preview `83:CB:68…` |
| Stable | `com.anychess.app` | Production — hors de ce workflow | Keystore release Stable |

Pour toute fonctionnalité « prête à tester sur le Pixel », livrer une **APK Preview autonome** (bundle JS + Vosk embarqués, sans Metro ni Internet). Ne pas demander de test manuel exclusif sur Dev.

## Preview — construction reproductible

1. Branche basée sur l’intégration courante (`major-update/0.0.8` ou équivalent), **pas** `main`.
2. Incrémenter `versionCode` Preview dans `lib/app/androidVariants.cjs` (doit être **strictement supérieur** à la dernière Preview installée ; après vc9 → **10+**).
3. Mettre à jour les tests (`lib/app/__tests__/previewVariant.test.mjs`) et `signing/preview-release-cert.json` (`lastKnownVersionCode`).
4. Pousser la branche Git (EAS build depuis le commit distant).
5. Depuis `artifacts/mobile` :

```bash
export ANYCHESS_VARIANT=preview
export ANYCHESS_PREVIEW_EAS_OWNER=anychess
export ANYCHESS_PREVIEW_EAS_PROJECT_ID=f42b44f4-73ce-4752-82d9-38d12f094d55
mkdir -p .eas && printf '%s\n' '{"projectId":"f42b44f4-73ce-4752-82d9-38d12f094d55"}' > .eas/project.json
node scripts/check-preview-build.mjs --local
npx eas-cli@latest build -p android --profile preview --non-interactive --freeze-credentials --wait
```

`--freeze-credentials` est **obligatoire** : ne jamais régénérer la clé EAS Preview (sinon installation incompatible sur le Pixel).

6. Télécharger l’APK, vérifier :
   - package `com.anychess.preview`
   - `versionName` / `versionCode` attendus
   - certificat SHA-256 = `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C`
   - présence de `assets/vosk/fr.model.zip` et `assets/vosk/en.model.zip`
   - présence d’un bundle JS embarqué (`index.android.bundle` / Hermes)
7. Publier une prerelease GitHub `vX.Y.Z-preview-<shortsha>` avec lien durable + SHA-256 du fichier.
8. Documenter dans `docs/0.0.8-preview-….md` (ou équivalent).

## Interdits

- Fusion dans `main` / modification Stable sans demande explicite.
- Désinstallation Preview ou effacement des données pour « forcer » une install.
- Nouvelle signature Preview, changement de package, OTA / `expo-updates` / `channel` EAS.
- Remplacer Preview par Dev pour la recette Pixel hors ligne.
- Commit de keystores, `.signing/`, ou secrets.

## Dev — rappel

Dev reste utile pour itérer vite. APK Dev locale : `node scripts/build-android-apk.mjs development` (restaure `FA:C6:17…` via `ensure-dev-debug-keystore.mjs`). Voir `docs/android-signing.md` et `docs/0.0.8-dev-apk-signing-block.md`.
