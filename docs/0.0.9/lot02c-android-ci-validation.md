# ANYCHESS — Validation Android automatisée avant vc5

**Date :** 2026-12-15  
**Branche :** `cursor/library-product-02c-252d` (PR #233, brouillon)  
**HEAD vérifié avant intervention :** `185a21e493a54658af92fe3383a8ac1fe6ffe39a`  
**SHA A+B+C verts (infra) :** `5d1ab4d34450ff9a04fef170e0adeb5512dfba81`  
**Run :** [49466776748](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/49466776748) — success A+B+C  
**vc5 :** **non autorisée** — aucune publication à Florian.

## 1. Solution Android retenue

GitHub Actions `ubuntu-latest` + KVM + `reactivecircus/android-emulator-runner@v2` + API 35 / x86_64 + APK rehearsal interne + Maestro.  
Pixel ARM64 non remplacé. Stockfish arm64-only → moteur analyseur limité sur CI.

## 2. Workflow

`.github/workflows/rehearsal-android-emulator.yml` — déclenchement `push` filtré (`TRIGGER`) sans toucher `main` ; `workflow_dispatch` présent mais **403** pour le bot. Distribution workflows non modifiés.

## 3. Résultats des exécutions réelles

| Run | SHA | Résultat |
| --- | --- | --- |
| 49459219733 | `3cd2165` | PASS A+B (console sqlite_v1/100/2) |
| 49464347227 | `012d707` | PASS A+C ; FAIL B adb offline |
| **49466776748** | **`5d1ab4d`** | **PASS A+B+C** (exit 0) |

Preuves : `docs/0.0.9/rehearsal-ci-5d1ab4d-evidence/`

### Lecture critique de C (capture `scenario-c-reader.png`)

Maestro a vu `game-workspace`, mais l’écran montre **« Something went wrong »**, plateau **départ**, compteur **0/0**, moteur indisponible (attendu x86).  
**Cause :** `analyzer.tsx` (et `repertoire-analysis.tsx`) appelaient le singleton historique `gameLibraryStore` au lieu de `getActiveGameLibraryStore()` — la bibliothèque SQLite injectée listait les parties, mais l’ouvreur lisait le mauvais store → exception → plateau vide.  
**Correctif :** basculer ces écrans sur `getActiveGameLibraryStore` + assertions Maestro `assertNotVisible game-analyzer-error`.

## 4. Défauts supplémentaires découverts

1. **Store actif vs singleton** (ci-dessus) — défaut produit réel masqué par des asserts trop faibles.  
2. Stockfish arm64-only sur CI x86_64.  
3. D/E NOT_IMPLEMENTED.  
4. Dispatch Actions 403.  
5. Flakes Maestro (bandeau / double stopApp).

## 5. Corrections (sans APK Florian)

- openPublishedStore rehearsal (`185a21e`)  
- ABI x86_64 CI, Maestro A/B/C, deep link console  
- **analyzer + repertoire-analysis → getActiveGameLibraryStore**  
- Test garde `analyzerUsesActiveStore.test.ts`

## 6–7. Captures / couverture

A/B home+console OK. C library OK ; lecteur **défectueux** sur `5d1ab4d` (preuve blank board archivée).  
D/E NOT_IMPLEMENTED. Mutations UI Maestro encore partielles (AsyncLike OK).

## 8. Risques

x86 ≠ Pixel ; C doit re-passer au vert après correctif store ; D/E absents.

## 9. Coût

~15–20 min / run A+B+C. Aucune dépense extra.

## 10. SHA

Tip après correctif store : voir tip de branche après push.  
Référence A+B+C infra : `5d1ab4d34450ff9a04fef170e0adeb5512dfba81`.

## 11. Verdict

**Encore bloqué avant vc5.**  
Automatisation Android opérationnelle ; A/B prouvés ; C a révélé un défaut d’ouverture de partie (store). Ne pas demander vc5 tant que C n’affirme pas un plateau chargé sans `game-analyzer-error`, et sans D/E / Pixel.
