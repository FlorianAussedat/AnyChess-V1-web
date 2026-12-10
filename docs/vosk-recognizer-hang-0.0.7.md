# AnyChess 0.0.7 — Audit hang Recognizer.ctor (Pixel 8 Pro)

## Contexte diagnostic (Pixel 8 Pro, Dev d8ac93f + Metro e315bfd)

- `nativeLibLoaded=true`, `bundledFr/En=true`, `treeOk=true` (11 fichiers)
- `loadProbeOk=true` alors que `loadedPath=n/a`, `readyMarker=none`
- `modelBusy=true`, `lastNativeOp=load:Recognizer.ctor` figé ~46 s
- RAM ~2,8 Go libres, stockage OK, Android SDK 37, arm64-v8a, Vosk 0.3.75

Ce n’est **plus** un problème de téléchargement / décompression.

## Cause racine

1. **`Recognizer(model, rate, grammarJson)` avec `grammarJson="[]"`**  
   JS envoie `OPEN_VOSK_GRAMMAR = '[]'` pour la dictée libre. Le natif passait cette chaîne au constructeur à 3 arguments. Sur Pixel 8 Pro / SDK 37, ce ctor peut rester bloqué indéfiniment dans le JNI Kaldi (breadcrumb figé à `load:Recognizer.ctor`).

2. **`loadProbeOk` ≠ moteur prêt**  
   Le probe ne fait que `Model(path)` puis `close()`. Il ne crée pas de `Recognizer`, n’écrit pas READY, et ne renseigne pas `loadedPath`. D’où `loadProbeOk=true` avec `loadedPath=n/a`.

3. **`modelBusy=true` dans le diagnostic**  
   L’ancienne `diagnoseAll` tournait sous `withModelLock`, donc `modelBusy` était toujours vrai pendant le snapshot — faux positif. De plus, un chargement réellement bloqué dans `Recognizer.ctor` laisse `modelBusy` vrai tant que le worker n’a pas fini.

4. **File Expo `modulesQueue`**  
   Les ctors longs ne doivent pas bloquer la queue partagée ; le travail lourd reste sur le thread `vosk-asr` avec résolution via `Promise` (pas de `Future.get()`).

## Corrections

- Constructeur **2 arguments** `Recognizer(model, SAMPLE_RATE)` puis `setMaxAlternatives` / `setWords`.
- `setGrammar` / grammaire dans le ctor **uniquement** si la liste de phrases est non vide ; `"[]"` = free (no-op).
- Breadcrumbs minutés : `Model.ctor`, `Recognizer.ctor`, `setMaxAlternatives`, `setWords`, `grammar` (avant/après + durée ms).
- `diagnoseAll` hors `modelBusy` ; champs `engineReady`, `modelBusyForMs`, `grammar`, `loadProbeMeaning`.
- JS : refuse un second `ensure`/`load` si `isModelBusy` ; ne wipe pas pendant un lock natif.
- Pas de second moteur concurrent ; pas de `close()` d’objet natif en cours d’usage.

## Compatibilité

- Vosk 0.3.75 + JNA embarquée : inchangé ; `pageSizeHint` exposé dans le diagnostic.
- Stockfish : inchangé ; le lock modèle reste sérialisé sur `vosk-asr` (pas de partage de mutex avec Stockfish).
- Modèles embarqués, dictée hors ligne, données utilisateur : préservés.

## Validation

| Test | Résultat |
|------|----------|
| Unitaires speech (grammar / diagnostic / session) | OK |
| `tsc --noEmit` | OK |
| `assembleDebug` Dev `com.anychess.dev` vc1 | BUILD SUCCESSFUL |
| Symboles DEX | `engineReady`, `isModelBusy`, `loadProbeMeaning`, `load:Recognizer.ctor`, `E_BUSY` |
| Pixel 8 Pro | Après install APK : Diagnostic → `engineReady=true`, `lastNativeOp` avec `load:READY` et durées, `grammar.kind=free` |

## APK Dev

- SHA : `b68c369`
- Lien durable : https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.7-dev-b68c369/AnyChess-Dev-0.0.7-b68c369.apk
- Fiche : `artifacts/mobile/docs/0.0.7-dev-vosk-recognizer-hang-b68c369.md`
- Même certificat debug Expo, versionCode 1 — mise à jour sans désinstallation.
