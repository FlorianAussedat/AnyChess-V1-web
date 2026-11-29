# AnyChess 0.0.7 — Rapport dictée Vosk (chargement modèle)

## SHA de référence

- Branche de travail : `cursor/vosk-load-failure-252d` (base `major-update/0.0.7`)
- Commit APK : `422d571`
- APK Dev précédent : SHA `f5c718b` (prerelease `v0.0.7-dev-f5c718b`)
- **Nouvel APK Dev** : [AnyChess-Dev-0.0.7-422d571.apk](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.7-dev-422d571/AnyChess-Dev-0.0.7-422d571.apk)  
  (prerelease `v0.0.7-dev-422d571`)
- Package : `com.anychess.dev` — versionCode `1` — certificat debug Expo  
  SHA-256 `FA:C6:17:45:DC:09:03:78:6F:B9:ED:E6:2A:96:2B:39:9F:73:48:F0:BB:6F:89:9B:83:32:66:75:91:03:3B:9C`
- `libvosk.so` arm64-v8a embarqué (~10 Mo) — compatible Pixel 8 Pro

## Cause identifiée

1. **Vérification d’installation trop faible**  
   `install()` et `status()` ne contrôlaient que `conf/model.conf` et `am/final.mdl`.  
   Une décompression partielle (ou interrompue) peut laisser ces deux fichiers tout en corrompant `ivector/final.ie` / `graph/*.fst`.  
   `Model()` échoue alors alors que l’UI croit le modèle « présent ».

2. **Erreur native opaque**  
   L’échec de `Model(path)` était ramené à `IllegalStateException("load")` sans message JNI/Kaldi. Impossible de distinguer arbre incomplet, ABI, ou OOM sans ADB.

3. **READY uniquement après succès — mais messages UI divergents**  
   READY n’était écrit qu’après un `Model()` réussi (correct).  
   En revanche, sous le bouton Parler, tout statut ≠ `installed` affichait « il faut télécharger le modèle », alors que la bannière proposait correctement « Préparer » pour un arbre `unpacked`.

4. **Compatibilité Pixel 8 Pro / ABI**  
   Les bibliothèques `vosk-android:0.3.75` embarquent `arm64-v8a` (et autres ABI). Pixel 8 Pro (Tensor G3, Android 14+) est compatible.  
   La taille ~16 Ko de `libvosk.so` wrapper + libs Kaldi embarquées est normale ; ce n’est pas la cause.

5. **Modèle anglais**  
   Même schéma de fichiers requis ; ZIP EN vérifié (SHA + `Model()` host OK). Même risque de décompression partielle.

## Corrections

- Vérification complète de l’arbre Kaldi (`VOSK_REQUIRED_FILES` côté JS, miroir natif).
- `install()` refuse un arbre incomplet ; `load()` ré-extrait depuis le ZIP conservé si besoin, n’écrit READY qu’après `Model()` réussi, capture l’exception native détaillée.
- Diagnostic Dev copiable (`diagnoseAll`, Paramètres → Diagnostic Vosk, route `/dev/vosk-diagnose`).
- Réparation locale sans re-téléchargement quand le ZIP est encore là ; sinon wipe + nouveau téléchargement.
- Messages Parler unifiés : `offlineModelRepairNeeded` vs `offlineModelNeeded`.
- Aucun repli vers la reconnaissance en ligne.

## Validation exécutée

| Test | Nature | Résultat |
|------|--------|----------|
| Unitaires `offlineModelFlow` / `offlineModelSession` / `voskDiagnostic` | Simulation JS | OK |
| SHA + `Model()` FR/EN via **Vosk Python host** (pas JNI Android) | Moteur natif Linux, pas émulateur | FULL_OK ; arbre `final.ie` tronqué → FAIL attendu |
| `assembleDebug` local → APK `com.anychess.dev` | Build natif réel (Gradle) | BUILD SUCCESSFUL ; symboles `diagnoseAll` / `modelTreeOk` présents dans le DEX |
| Émulateur Android / install Pixel | Non exécuté ici (pas d’émulateur/ADB device) | À confirmer sur Pixel : installer l’APK, Paramètres → Diagnostic Vosk |

Le problème n’est **pas** déclaré résolu sur Pixel tant que le diagnostic Dev ne montre pas `loadProbeOk=true` et `status=installed` après Préparer.
