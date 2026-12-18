# Lot 06 — Campagnes CI infra (post-15130116)

**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)  
**Tip vérifié :** `9aa6bb438243d13fa5e92e72fa98f7333e9fb40e`  
**Date :** 2026-12-18

## Workflows

1. `.github/workflows/library-sync-isolated-supabase.yml`  
   - Script : `scripts/library-sync-auth-rest-local.sh`  
   - Smoke : `scripts/library-sync-supabase-smoke.mjs` (signup×2, pagination 75, isolation 403, conflit 409)

2. `.github/workflows/preview-sqlite-upgrade-emulator.yml`  
   - Matrice certificats Preview ≠ Rehearsal  
   - Harnais Node upgrade/migrate/sync  
   - Émulateur : `artifacts/mobile/ci/preview-sqlite-upgrade/run-upgrade-recipe.sh`  
   - Classification : `classify-upgrade-kind.mjs` → attendu `simulation_rehearsal`

## Résultats effectifs (tip `9aa6bb43`)

| Campagne | Run | Conclusion | Preuve |
| --- | --- | --- | --- |
| Library Sync Isolated Supabase | [50248006156](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/50248006156) | **success** | `{"ok":true,"owners":2,"events":75,"auth":"gotrue","rest":"postgrest","production":false}` |
| Certificate matrix | job in [50248006082](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/50248006082) | **success** | Preview ≠ Rehearsal pins |
| Node Preview upgrade harness | idem | **success** | migrate/sync tests sous flags |
| Emulator in-place upgrade | idem | **success** | classé `simulation_rehearsal` ; install/`-r` OK |

Checks tip : **4/4 success** (notification CI branch).

## Distinction certificats

| Kind | Package | Cert | Statut cette campagne |
| --- | --- | --- | --- |
| `preview_compatible` | `com.anychess.preview` | Preview release | **non produit** (pas d’APK Preview signée / distribuée) |
| `simulation_rehearsal` | `com.anychess.storage.rehearsal` | Rehearsal release | **PASS** sur émulateur CI |

## Verdict Pixel

Voir [sqlite-preview-candidate-verdict.md](./sqlite-preview-candidate-verdict.md).
