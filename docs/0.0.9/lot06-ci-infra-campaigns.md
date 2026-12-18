# Lot 06 — Campagnes CI infra (post-15130116)

**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)  
**Déclenchement :** bump `scripts/library-sync-TRIGGER` + `artifacts/mobile/ci/preview-sqlite-upgrade/TRIGGER`

## Workflows

1. `.github/workflows/library-sync-isolated-supabase.yml`  
   - Script : `scripts/library-sync-auth-rest-local.sh`  
   - Smoke : `scripts/library-sync-supabase-smoke.mjs` (signup×2, pagination 75, isolation 403, conflit 409)

2. `.github/workflows/preview-sqlite-upgrade-emulator.yml`  
   - Matrice certificats Preview ≠ Rehearsal  
   - Harnais Node upgrade/migrate/sync  
   - Émulateur : `artifacts/mobile/ci/preview-sqlite-upgrade/run-upgrade-recipe.sh`  
   - Classification : `classify-upgrade-kind.mjs` → attendu `simulation_rehearsal`

## Résultats (à remplir après runs)

| Campagne | Run | Conclusion | Notes |
| --- | --- | --- | --- |
| Library Sync Isolated Supabase | _pending_ | _pending_ | |
| Preview SQLite Upgrade Emulator | _pending_ | _pending_ | |

## Verdict Pixel (slot)

_À compléter lorsque les deux campagnes sont terminales._
