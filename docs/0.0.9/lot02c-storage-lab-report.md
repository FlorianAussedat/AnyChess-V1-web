# Storage Lab · Rapport d’implémentation

## SHA

|Réf|Valeur|
|---|---|
|Base 02C (HEAD vérifié)|`56b9468415eaa63cbe279e46bc022509318a8f27`|
|Branche|`cursor/storage-lab-android-ea59`|
|SHA contenu lab|`aca7d9be27f84e2b7dd4c79eab9564fb3c3c1bf8`|
|PR|[#231](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/231) (brouillon) — SHA tip = HEAD de `cursor/storage-lab-android-ea59`|

## Réalisé

1. **Isolation** — variante `storagelab` / package `com.anychess.storagelab` / boot hors cloud / versionCode lab = 1 (indépendant).
2. **Adaptateur** — `labKind: 'android_storage_lab'` sur `migrateSynthetic` sans relâcher le sceau Node historique ; Expo SQLite via `openNativeStorageLab`.
3. **UI** — `StorageLabScreen` : tailles 0 / 100 / 1k / 10k / 50k, matrice, guide force-stop, export Share texte+JSON.
4. **Instrumentation** — timings de phase, temps de reprise, decode mémoire Node si présent, freeBytes injecté, tailles fichier SQLite quand mesurables ; **PSS Android = `unavailable`** (aucune estimation substituée).
5. **Docs** — build debug documenté, checklist Pixel, ce rapport.

## Résultats des tests

|Contrôle|Résultat|
|---|---|
|`npm run test:storage-lab`|**16/16 pass**|
|Metro `ANYCHESS_VARIANT=storagelab EXPO_PUBLIC_APP_CLIENT=storagelab expo export --platform android`|**OK** (bundle Android exporté)|
|`npx tsc --noEmit` (artifacts/mobile)|**OK** (exit 0)|
|Suite générale npm test|Non rejouée en entier ; inventaire 02C inchangé (échecs préexistants hors scope lab)|

## Risques résiduels

|Risque|Mitigation|
|---|---|
|PSS Android non mesuré|Documenté ; sonde native future|
|Force-stop non automatisable|Parcours guidé UI|
|KV mémoire vs AsyncStorage pour reprise après kill|`createAsyncStorageLabKv` fourni ; matrice device actuelle utilise Memory pour les scénarios non physiques|
|APK non encore produite|Procédure debug documentée ; EAS non déclenché|
|Bibliothèques 50k sur device bas de gamme|UI expose la taille ; démarrer par 100 / 1k|

## Hors scope respecté

#230 intacte · pas d’activation · pas de données utilisateur · pas de Supabase · pas de versionCode produit · pas de lot 03 · pas d’EAS · pas d’APK dans cette passe.
