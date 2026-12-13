# Storage Lab vc3 — Cause racine démontrée et correction structurelle

## Symptôme (vc1 et vc2, Pixel 8 Pro, mode avion)

Écran produit **Stockage protégé / marker_missing**. `StorageLabScreen` absent.

## Audit des APK distribuées

| | vc1 | vc2 |
|---|---|---|
| Package / label | `com.anychess.storagelab` / AnyChess Storage Lab | idem |
| versionCode | 1 | 2 |
| `assets/app.config` | `storageLab:true`, variant storagelab | idem |
| Bundle Hermes | ~8,46 Mo | ~8,46 Mo |
| Contient `expo-router` / boot produit | oui | oui |
| Signature | cert lab `EA:28:7E:…:6F:07` | **identique** |

## Pourquoi vc2 a échoué (preuve)

1. **Point d’entrée inchangé** : `package.json` → `expo-router/entry` → `app/_layout.tsx`.
2. `_layout.tsx` importe **avant** toute condition le bootstrap produit (`runStorageMigrations`, `startLocalWorkspace`, cloud, personal backup) et évalue `STORAGE_LAB` une fois au chargement du module.
3. La détection vc2 via `require('expo-constants').default` / `EXPO_PUBLIC_*` n’a **pas** empêché l’exécution du chemin produit sur appareil (écran `PersonalBackupRecoveryScreen` observé). Les tests Node mockaient l’identité et ne chargeaient pas Hermes/Android.
4. `marker_missing` = `runStorageMigrations` voit des clés AsyncStorage sans `schemaVersion` — protections produit, pas une bibliothèque utilisateur historique du lab.

## Correction structurelle vc3

- Entrée exclusive `storageLab/entry.js` → `StorageLabRoot` → `StorageLabScreen`.
- Plugin `withStorageLabEntry` : **remplace** (sans se faire écraser) le `entryFile` Gradle Expo `resolveAppEntry` par `../../storageLab/entry.js`.
- Bannière de diagnostic au démarrage : `entry`, package, variant, versionCode, git, clientEnv.
- Moteur 02C toujours partagé via les runners lab (`migrateSynthetic`), sans charger le layout produit.
- `versionCode` **3**, **même certificat** que vc1/vc2.

## Preuves sur l’APK vc3 (hors Pixel)

| Contrôle | Résultat |
|---|---|
| `applicationId` / vc | `com.anychess.storagelab` / **3** |
| Cert SHA-256 | `ea287e0c…6f07` (= vc1/vc2) |
| Gradle `entryFile` | unique → `storageLab/entry.js` |
| Taille bundle Hermes | **4,38 Mo** (vs 8,46 Mo vc1/vc2) |
| `storage-lab-boot-diagnostics` / `storage-lab-run-matrix` | présents |
| `expo-router` / `home-scroll` / `anychess-boot-bridge` / `personal-backup-recovery-screen` | **absents** |
| Tests Node storage-lab | 26/26 (structure + isolation — **pas** une preuve de boot Android) |

## Émulateur / appareil dans cet environnement

**Aucun test d’exécution Android réel possible ici** : pas de `/dev/kvm`, pas d’accélération — l’image `system-images;android-35;google_apis;arm64-v8a` est installable mais non utilisable de façon fiable pour une recette de démarrage. La validation runtime reste à faire sur le Pixel (mise à jour vc3 sans désinstall).

## Limites

#230 / #231 brouillon · pas d’activation migration · pas de Supabase · Stable/Preview inchangés · pas de lot 03.
