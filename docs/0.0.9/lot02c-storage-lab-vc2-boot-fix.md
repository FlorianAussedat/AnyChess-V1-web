# Storage Lab vc2 — Diagnostic et correctif démarrage

## Symptôme (vc1 / Pixel 8 Pro, mode avion)

Écran produit **Stockage protégé** — `Données antérieures sans version (marker_missing)`.
`StorageLabScreen` n’apparaissait pas.

## Cause racine

1. `app/_layout.tsx` gate : `STORAGE_LAB = isStorageLabRuntime()` ne lisait que `process.env.EXPO_PUBLIC_APP_CLIENT`.
2. Dans l’APK vc1, `assets/app.config` était correct (`storageLab: true`, `package: com.anychess.storagelab`), mais `EXPO_PUBLIC_APP_CLIENT` n’était **pas** inlineé à `storagelab` dans le bundle Hermes.
3. `STORAGE_LAB === false` → bootstrap produit (`startLocalWorkspace` → `runStorageMigrations`).
4. AsyncStorage non vide sans `anychess.storage.schemaVersion` → `StartupBlocked('marker_missing')` → `PersonalBackupRecoveryScreen`.

Ce n’était pas une vraie bibliothèque utilisateur historique : le lab tombait dans les protections produit sur une install neuve / sandbox lab.

## Correctif (sans affaiblir Stable/Preview)

- `isStorageLabRuntime` / `shouldBypassProductBootstrap` : détection via **package Android embarqué** `com.anychess.storagelab` (et flags coherents). Les packages `com.anychess.app` / `preview` / `dev` restent fermés.
- Metro : ne rétablit plus `EXPO_PUBLIC_APP_CLIENT=dev` sous variante storagelab ; `.env.storagelab` commité.
- `versionCode` lab **2** (même signature que vc1 pour mise à jour in-place).

## Tests

- `npm run test:storage-lab` : 22/22 (dont `storageLabBoot.test.ts` neuf/redémarrage + non-régression Stable/Preview).
- `tsc --noEmit` : OK.

## APK vc2

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storagelab` |
| versionCode | 2 |
| Signature | même cert que vc1 (`EA:28:7E:…:6F:07`) |
| Git embarqué | `78db9c8b074ed539d8a4c7294d1081c908c85f91` |
| SHA-256 APK | `4be758a6438e34801fea10d514b1ea9de37bfbfc271b522937c9020480399cbf` |
| Tag | `storage-lab-vc2` |
