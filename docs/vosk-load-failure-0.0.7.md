# AnyChess 0.0.7 — Rapport dictée Vosk (chargement modèle)

## SHA de référence

- Branche de travail : `cursor/vosk-load-failure-252d` (base `major-update/0.0.7`)
- APK Dev précédent distribué : SHA `f5c718b` (prerelease `v0.0.7-dev-f5c718b`)
- Package conservé : `com.anychess.dev` — certificat debug Expo inchangé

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
| Émulateur Android / APK installé sur Pixel | Non exécuté dans cet environnement (pas d’ADB/SDK émulateur ici) | À confirmer sur appareil via le nouvel APK + diagnostic Dev |

Le problème n’est **pas** déclaré résolu sur Pixel tant que le diagnostic Dev ne montre pas `loadProbeOk=true` et `status=installed` après Préparer.
