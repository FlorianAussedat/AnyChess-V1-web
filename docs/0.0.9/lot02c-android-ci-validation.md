# ANYCHESS — Validation Android automatisée avant vc5

**Date :** 2026-12-15  
**Branche :** `cursor/library-product-02c-252d` (PR #233, brouillon)  
**SHA courant :** `8b8042da3f26e90a5ed0019309bcf36e3ddbb0d9`  
**Run partiel (C/D/E verts, B flake adb) :** [49491050173](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/49491050173)  
**vc5 :** **non autorisée** — aucune publication à Florian.

## 1. Solution Android retenue

GitHub Actions `ubuntu-latest` + KVM + `reactivecircus/android-emulator-runner@v2` + API 35 / **x86_64** + APK rehearsal interne (`ANYCHESS_ANDROID_ABI`) + **Maestro**.  
Pixel ARM64 **non remplacé**. Stockfish arm64-only → moteur analyseur limité sur CI.

## 2. Workflow

`.github/workflows/rehearsal-android-emulator.yml`  
Déclenchement : `push` filtré (`TRIGGER`). Scénarios défaut : `A,B,C,D,E`.  
Backoff Maven 429 + dismiss ANR + settle/retry adb (device offline).

## 3. Résultats (run 49491050173 / SHA `8b8042d`)

| Scénario | Résultat | Preuve |
| --- | --- | --- |
| A virgin | **PASS** | home + console |
| B 2e boot | **FAIL flake** | Maestro `device offline` au `launchApp` (~1 s) — hors produit |
| C lib / rename / prefs / openings | **PASS** | g99 lisible + rename + paramètres + openings hub |
| D force-stop | **PASS** | rename `D-Persist-98` → `am force-stop` → titre + verify OK |
| E backup / restore | **PASS** | sauvegardes UI + backup méta + fixture 100↔20↔100 + restore |

Artefacts partiels : `docs/0.0.9/rehearsal-ci-8b8042d-evidence/`  
Correctif en cours : retry Maestro + `settle_adb` avant chaque scénario.

## 4. Défauts découverts / corrigés

1. Store actif vs singleton (corrigé antérieurement).  
2. Contrôles Maestro hors écran (scrollUntilVisible + `rehearsal-last-result`).  
3. Flake adb `device offline` entre A et B (retry recipe).  
4. Stockfish arm64-only sur CI x86 (attendu).

## 5. Verdict

**C, D et E démontrés sur émulateur x86_64** dans le même run que le flake B.  
Relance A–E avec settle/retry pour verdir B. Pixel ARM64 + **accord Florian** toujours requis avant vc5.

**Ne pas demander vc5 maintenant.**
