# Storage Lab vc12 — Instrumentation & préparation optimisations

**Statut** : version de référence instrumentée — **aucune** optimisation structurelle du moteur. Attendre les mesures Pixel vc12 avant O1–O8.

| Champ | Valeur |
| --- | --- |
| versionCode | **12** |
| Package | `com.anychess.storagelab` (inchangé) |
| Certificat | inchangé (`EA:28:7E:0C…6F:07`) |
| Base | audit approuvé `lot02c-storage-lab-perf-audit-vc11.md` |
| PR | #231 (brouillon) · #230 (brouillon) |

## Objectif

Quantifier les causes du ralentissement 1 000 → 10 000 (ratio Pixel ×41,1). L’hypothèse O(n log n) seule **ne suffit pas** ; vc12 mesure sans changer digests, `batchSize=100`, index, journal, verrous, reprise, intégrité.

## Instrumentation (lab-only)

`PerfProbe` (`artifacts/mobile/lib/storageLab/perfProbe.ts`) activé via `withPerfProbe` dans le runner matrice. Hors lab : `getActivePerfProbe() === null` → zéro overhead hors null-check.

Catégories (inclusif / exclusif + appels + moyenne) :

generate_library · read_source · decode_validate · sha256 · fingerprints · canonical · sqlite_insert · sqlite_select · sqlite_tx · journal · copy · verify_projections · recompute_digests · fk_check · integrity_check · publish · close_reopen · instrumentation

UI progress throttlé (≥500 ms hors jalons) pour ne pas écrire/rafraîchir à chaque ligne.

## Mémoire / disque

- PSS : before / peak observé / after ; timestamps first/last ; interval demandé vs observé ; fenêtre ; estimation d’échantillons manqués.
- Distinction **pic observé ≠ max absolu**.
- SQLite/WAL/SHM/journal : status `present` | `absent` | `unavailable` par phase.

## UI

- Volume exact **5 000** + budgets/préflight.
- Recette Pixel vc12 : **1 000 puis 5 000** (éviter 10k/50k avant analyse).
- Affichage : durée, copy/verify exclusifs, top postes, appels SQLite/SHA, PSS, tailles fichiers, assertions.

## Export Android

Fichiers via `expo-file-system` + partage `expo-sharing` (plus de `Share.share({ message })` pour JSON volumineux) :

- `storage-lab-summary-vc12.txt`
- `storage-lab-volume-{n}.json`
- `storage-lab-consolidated-vc12.json`
- `storage-lab-proofs-vc12.json` (preuves + tentatives échouées)

## UX after_commit

Invitation « forcer l’arrêt » **uniquement** si `holdProof.postCommitVerified && armed && lastStage === after_commit`. Sinon libellé preuve historique / migration publiée. Preuves vc10/vc11 conservées.

## Benchmark Node

Voir [lot02c-storage-lab-vc12-node-bench.md](lot02c-storage-lab-vc12-node-bench.md). Fixtures/digests identiques ± instrumentation. **Node ≠ Pixel**.

## Non-régression

- `batchSize` = 100 inchangé
- Digests / sémantique inchangés
- Index SQL / journal / verrous / reprise / integrity inchangés
- Tests : `pnpm test:storage-lab` + `pnpm test:game-library-sqlite` + typecheck OK

## Recette Pixel minimale (vc12)

1. Installer APK vc12 **par-dessus** vc11 (même package/cert).
2. Environnement → OK.
3. Matrice **n=1000** → noter perf UI (copy/verify/SHA/INSERT/PSS/fichiers).
4. Matrice **n=5000** → idem.
5. Export fichiers (TXT + JSON) → ouvrir hors appareil, vérifier non tronqué.
6. (Optionnel) after_commit : préparer → forcer arrêt seulement si bannière **armed** ; sinon ne pas forcer.
7. **Ne pas** lancer 10k/50k avant analyse des % vc12.

## Interdits

Pas de migration réelle, purge, Supabase, Stable/Preview, lot 03, optimisation moteur avant Pixel vc12.
