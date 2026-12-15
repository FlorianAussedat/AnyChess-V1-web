# ANYCHESS — Validation Android automatisée avant vc5

**Date :** 2026-12-15  
**Branche :** `cursor/library-product-02c-252d` (PR #233, brouillon)  
**SHA final vérifié :** `72c91d371209a6f2475d8e6d1a561748ebc3b0b6`  
**Run :** [49494708950](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/49494708950) — **success A+B+C+D+E**  
**vc5 :** **non autorisée** — aucune publication à Florian.

## 1. Solution Android retenue

GitHub Actions `ubuntu-latest` + KVM + `reactivecircus/android-emulator-runner@v2` + API 35 / **x86_64** + APK rehearsal interne (`ANYCHESS_ANDROID_ABI`) + **Maestro**.  
Pixel ARM64 **non remplacé**. Stockfish arm64-only → moteur analyseur limité sur CI.

## 2. Workflow

`.github/workflows/rehearsal-android-emulator.yml`  
Déclenchement : `push` filtré (`TRIGGER`). Scénarios défaut : `A,B,C,D,E`.  
Backoff Maven 429 + dismiss ANR + `settle_adb` + 1 retry Maestro (device offline).

## 3. Résultats (run 49494708950)

| Scénario | Résultat | Preuve |
| --- | --- | --- |
| A virgin | **PASS** | home + console `sqlite_v1` / 100 / 2 |
| B 2e boot | **PASS** | home + console ; génération set |
| C lib / rename / prefs / openings | **PASS** | g99 lisible → rename → paramètres → openings hub |
| D force-stop | **PASS** | rename `D-Persist-98` → `am force-stop` (pid gone) → titre + Verify OK |
| E backup / restore | **PASS** | sauvegardes UI + backup méta + fixture 100↔20↔100 + restore + Verify OK |

Artefacts : `docs/0.0.9/rehearsal-ci-72c91d3-evidence/`  
APK sha256 : `c1a1a0188db3b8368eb0177883312140854403a15eac42870852baf4cad6ee16` — abi x86_64, `notPixelDelivery: true`.  
Force-stop D : `pid_before=5897`, `pid_after=` (vide).

### Correctifs produit / CI validés

- `getActiveGameLibraryStore()` pour lecteur / analyseur.
- Console rehearsal : testIDs parcours + `rehearsal-last-result` (messages visibles après scroll).
- Fixture size `20` pour round-trip restore CI.
- Recipe D : mutate → `adb am force-stop` → verify (pas `killApp` Maestro).
- Flake adb : settle + retry Maestro.

## 4. Limites restantes

1. x86_64 ≠ Pixel ARM64.  
2. Stockfish arm64-only sur CI.  
3. Restore file-picker système hors Maestro (couvert via console `reloadRehearsalFixture`).  
4. **Accord Florian** requis avant vc5.

## 5. Verdict

**Émulateur A–E vert.** Encore **bloqué avant livraison vc5** (Pixel + accord explicite).

**Ne pas demander vc5 maintenant.**
