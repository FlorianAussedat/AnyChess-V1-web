# AnyChess 0.0.7 — TTS silencieux « Écouter puis reconstruire »

## Symptôme

Pixel 8 Pro, tip cumulatif post-#146 : aucune voix pendant la dictée orale.
Vosk OK. « Tester la voix » pouvait fonctionner.

## Cause racine

`speakSequence(flush=true)` appelait `speechService.cancel()` → `hardStop({ notify: true })`
→ `BlindSequenceContext` `onCancel(() => clearDictationTimer())` → `cancelledRef = true`
**avant** la boucle async. Le premier `speakAndWait` n’était jamais atteint.

Pas un problème de moteur TTS Android isolé : l’exercice s’auto-annulait.

## Correctif

- `flush` / `flushQueue()` utilisent `hardStop({ notify: false })`.
- `cancel()` / `stop()` notifient toujours (navigation, sortie).
- Dictée : `requireAudible: true` — mute / absence de voix → erreur UI, pas d’avance silencieuse.
- Mode audio Android (haut-parleur + duck) avant TTS ; `vosk.stop()` inchangé (écoute seule).
- Diagnostic TTS copiable dans Paramètres.

## Non-régression Vosk

Aucun changement dans `VoskAsrModule.kt` / grammaire free / Recognizer 2-arg (#146).

## Validation

| Test | Nature |
|------|--------|
| Unitaires speechCancel / ttsDiagnostic / race flush | Automatisé |
| Typecheck | Automatisé |
| Audio réel Pixel (Tester la voix + Écouter puis reconstruire) | Manuel appareil |
