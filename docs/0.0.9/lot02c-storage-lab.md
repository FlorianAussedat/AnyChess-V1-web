# 02C · AnyChess Storage Lab (préparation Android)

Laboratoire de stockage Android indépendant pour la recette native 02C et les lots de fiabilisation suivants. **Aucune APK n’a été compilée dans cette livraison** (arrêt avant build).

## Identité

|Champ|Valeur|
|---|---|
|Nom|AnyChess Storage Lab|
|Package|`com.anychess.storagelab`|
|Client|`EXPO_PUBLIC_APP_CLIENT=storagelab`|
|Variante|`ANYCHESS_VARIANT=storagelab`|
|versionCode|1 (indépendant — ne modifie pas app/preview/dev)|
|Scheme|`anychessstoragelab`|
|Base Git|HEAD 02C `56b9468415eaa63cbe279e46bc022509318a8f27` (#229 merge `6761a35…`)|
|PR|[#231](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/231) (brouillon)|
|SHA tip|HEAD de `cursor/storage-lab-android-ea59` (annoncé dans la PR)|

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
- Instrumentation : phases, decode mémoire Node si dispo, disque injecté, tailles SQLite ; **PSS Android = unavailable** (pas d’estimation substituée).

## Procédure de build APK (documentée, non exécutée)

1. Depuis `artifacts/mobile` :
   ```bash
   ANYCHESS_VARIANT=storagelab EXPO_PUBLIC_APP_CLIENT=storagelab \
     npx expo prebuild --platform android --clean
   ANYCHESS_VARIANT=storagelab EXPO_PUBLIC_APP_CLIENT=storagelab \
     cd android && ./gradlew :app:assembleDebug
   ```
2. Signature : keystore **debug** Android (package lab indépendant). Ne pas utiliser les keystores Preview/Stable.
3. Profil EAS `storagelab` présent dans `eas.json` pour référence — **ne pas déclencher EAS** dans ce lot.
4. Vérifier `applicationId=com.anychess.storagelab` et l’absence de `EXPO_PUBLIC_SUPABASE_*` requis au runtime.

## Checklist manuelle (Pixel)

Voir [lot02c-storage-lab-checklist.md](lot02c-storage-lab-checklist.md).

## Limites

#230 non fusionnée. PR lab en brouillon. Pas d’activation réelle, pas de données utilisateur, pas de Supabase, pas de versionCode produit, pas de lot 03, pas d’EAS, pas d’APK dans cette passe.
