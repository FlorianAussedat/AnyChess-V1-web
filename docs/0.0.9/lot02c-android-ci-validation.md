# ANYCHESS — Validation Android automatisée avant vc5

**Date :** 2026-12-15  
**Branche :** `cursor/library-product-02c-252d` (PR #233, brouillon)  
**HEAD avant intervention :** `185a21e493a54658af92fe3383a8ac1fe6ffe39a`  
**SHA final vérifié :** `9bd0f63e336f044651b5057daa1c05f849211838`  
**Run :** [49474193705](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/49474193705) — **success A+B+C**  
**vc5 :** **non autorisée** — aucune publication à Florian.

## 1. Solution Android retenue

GitHub Actions `ubuntu-latest` + KVM + `reactivecircus/android-emulator-runner@v2` + API 35 / **x86_64** + APK rehearsal interne (`ANYCHESS_ANDROID_ABI`) + **Maestro**.  
Pixel ARM64 **non remplacé**. Stockfish arm64-only → moteur analyseur limité sur CI (message attendu).

## 2. Workflow

`.github/workflows/rehearsal-android-emulator.yml`  
Déclenchement : `push` filtré (`TRIGGER`) — `main` intact. `workflow_dispatch` présent mais **403** bot.  
Backoff Maven 429 + dismiss ANR launcher intégrés.

## 3. Résultats (run 49474193705)

| Scénario | Résultat | Preuve |
| --- | --- | --- |
| A virgin | **PASS** | home + bandeau ; console `sqlite_v1` / 100 / 2 |
| B 2e boot | **PASS** | home + console ; génération set |
| C bibliothèque | **PASS** | root→child→g99→lecteur **avec coups** (White_99/Black_99, 0/4, e4 e5 Nf3 Nc6) |

Artefacts : `docs/0.0.9/rehearsal-ci-9bd0f63-evidence/`  
APK sha256 : `f5470a575f494b5cdc7f7ee72aced6c44afa95f9c33a18cd968f9215a457afb4` — abi x86_64, `notPixelDelivery: true`.

### Correctif produit validé

`analyzer.tsx` / `repertoire-analysis.tsx` utilisent désormais `getActiveGameLibraryStore()` (plus le singleton historique). Sur `5d1ab4d`, C ouvrait un plateau vide (« Something went wrong ») ; sur `9bd0f63`, la partie synthétique est réellement chargée. Asserts Maestro refusent `game-analyzer-error`.

## 4. Défauts découverts

1. Store actif vs singleton (corrigé).  
2. Stockfish arm64-only sur CI x86.  
3. D/E NOT_IMPLEMENTED.  
4. Flakes : Maven 429, Pixel Launcher ANR (contournements CI).

## 5. Corrections (sans APK Florian)

openPublishedStore rehearsal ; ABI CI ; Maestro A/B/C ; getActiveGameLibraryStore ; garde de test ; backoff Maven ; dismiss ANR.

## 6–7. Couverture

| Parcours | Statut |
| --- | --- |
| A/B démarrage + console | PASS émulateur |
| C lib / ouvrir partie lisible | PASS émulateur (partiel vs brief : pas rename/annotate/search UI) |
| D force-stop | NOT_IMPLEMENTED |
| E backup/restore | NOT_IMPLEMENTED |
| Moteur analyse | Indisponible x86 (attendu) |

## 8. Risques

x86_64 ≠ Pixel ARM64 ; D/E absents ; C Maestro partiel vs brief complet.

## 9. Coût

~20–30 min / run (cool-down Maven inclus). Pas de runner larger / Test Lab.

## 10. SHA final

**`9bd0f63e336f044651b5057daa1c05f849211838`**

## 11. Verdict

**Encore bloqué avant livraison vc5.**

Démontré sur **émulateur x86_64 uniquement** : 1er démarrage → accueil ; sqlite_v1/100/2 ; 2e démarrage ; bibliothèque + partie **lisible**.  
Manque : D/E ; C élargi ; recette Pixel ARM64 ; **accord Florian**.

**Ne pas demander vc5 maintenant.**
