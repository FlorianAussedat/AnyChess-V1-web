# 02C · AnyChess Storage Lab (préparation Android)

Laboratoire de stockage Android indépendant pour la recette native 02C et les lots de fiabilisation suivants. APK autonome arm64 publiée en prérelease GitHub `storage-lab-vc1` — voir [lot02c-storage-lab-apk-delivery.md](lot02c-storage-lab-apk-delivery.md).

## Identité

|Champ|Valeur|
|---|---|
|Nom|AnyChess Storage Lab|
|Package|`com.anychess.storagelab`|
|Client|`EXPO_PUBLIC_APP_CLIENT=storagelab`|
|Variante|`ANYCHESS_VARIANT=storagelab`|
|versionCode|12 (indépendant — ne modifie pas app/preview/dev ; vc1=1 … vc12=12)|
|Entrée JS|`storageLab/entry.js` (pin Gradle — pas le layout produit)|
|Scheme|`anychessstoragelab`|
|Base Git|HEAD 02C `56b9468415eaa63cbe279e46bc022509318a8f27` (#229 merge `6761a35…`)|
|PR|[#231](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/231) (brouillon)|
|SHA tip|`c61de60c46a4e6a104e002489874ff2bb1bc883f` (vc11)|
|APK|voir [lot02c-storage-lab-apk-delivery.md](lot02c-storage-lab-apk-delivery.md)|
|Cycle de vie|voir [lot02c-storage-lab-vc10-lifecycle.md](lot02c-storage-lab-vc10-lifecycle.md) · [vc11 reopen](lot02c-storage-lab-vc11-reopen.md)|
|Perf (post vc11)|voir [lot02c-storage-lab-perf-audit-vc11.md](lot02c-storage-lab-perf-audit-vc11.md) — audit|
|Instrumentation vc12|voir [lot02c-storage-lab-vc12-instrumentation.md](lot02c-storage-lab-vc12-instrumentation.md) · [bench Node](lot02c-storage-lab-vc12-node-bench.md) · [protocole Pixel](lot02c-storage-lab-vc12-pixel-protocol.md)|

Installation simultanée possible avec AnyChess, Preview et Dev. Sandbox Android distincte. Hors ligne. Pas de Supabase, pas de sync, pas de compte réel. Données synthétiques uniquement.

## Protections

- `migrateSynthetic({ labKind: 'android_storage_lab' })` exige `EXPO_PUBLIC_APP_CLIENT=storagelab` **et** le sceau SQL `fixture.02c=isolated`.
- Le chemin `labKind: 'node'` (harnais 02C historique) reste MemoryKV + Node uniquement.
- Les clients `app` / `preview` / `dev` / `standalone` échouent toujours en `synthetic_only`.
- Le boot Storage Lab court-circuite cloud, splash produit et migrations utilisateur.

## Contenu livré

- Variante Android + plugins standalone (sans signature Preview/Release).
- Harnais Node (`lib/storageLab/harnessNode.ts`) pour la matrice automatisée.
- Adaptateur natif Expo SQLite (`nativeSession.ts`, `nativeRunner.ts`).
- UI `StorageLabScreen` : tailles 0…50k, matrice, guide d’interruption forcée, export rapport.
- Instrumentation : phases, decode mémoire Node si dispo, disque natif, tailles SQLite/WAL/SHM/journal ; **PSS Android** via module `StorageLabMemory` (pic observé — jamais un max absolu garanti). Sans sonde → mémoire failed/not_run.

## Procédure de build APK (locale)

1. Placer le keystore lab dans `.signing/` + `storagelab-release.env` (voir fingerprints dans `signing/storagelab-release-cert.json`).
2. Depuis `artifacts/mobile` :
   ```bash
   unset EXPO_PUBLIC_SUPABASE_URL EXPO_PUBLIC_SUPABASE_ANON_KEY
   export ANYCHESS_VARIANT=storagelab EXPO_PUBLIC_APP_CLIENT=storagelab
   export EAS_BUILD_GIT_COMMIT_HASH=$(git rev-parse HEAD)
   source .signing/storagelab-release.env
   npx expo prebuild --platform android --clean
   cd android && ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a
   ```
3. Signature : keystore **Storage Lab** uniquement. Ne jamais réutiliser Preview/Stable.
4. Profil EAS `storagelab` = référence ; cette livraison a été compilée **en local**.

## Checklist manuelle (Pixel)

Voir [lot02c-storage-lab-checklist.md](lot02c-storage-lab-checklist.md) et [lot02c-storage-lab-apk-delivery.md](lot02c-storage-lab-apk-delivery.md).

## Limites

#230 et #231 non fusionnées. Pas d’activation réelle, pas de données utilisateur, pas de modification Supabase, pas de versionCode produit, pas de lot 03.
