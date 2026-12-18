# Activation Preview SQLite — mécanisme contrôlé (défaut OFF)

**Date :** 2026-12-18  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)

---

## Constantes (revue de code requise pour basculer)

| Flag | Défaut | Effet |
| --- | --- | --- |
| `PREVIEW_LIBRARY_SQLITE_MIGRATE` | **false** | Autorise `labKind: android_preview_isolated` + hook démarrage |
| `PREVIEW_LIBRARY_SQLITE_SYNC` | **false** | Autorise la sync paginée SQLite (remote injecté) |

Fichier : `previewLibrarySqliteActivation.ts`  
Hook démarrage : `app/_layout.tsx` → `startLocalWorkspace.maybeMigratePreviewLibrary` (no-op tant que le flag est false).

## Règles

1. Client doit être `EXPO_PUBLIC_APP_CLIENT=preview` **et** le flag compilé à true.  
2. Stable / Dev restent refusés (`synthetic_only`).  
3. Une install Preview réelle n’a **pas** de sceau `fixture.02c`. Le chemin `android_preview_isolated` refuse un DB scellé et n’emprunte pas le runtime Rehearsal.  
4. Sources KV **conservées**.  
5. Basculer un flag à `true` = changement revu + **GO Florian** (pas un env var public).

## Preuves

| Cas | Résultat |
| --- | --- |
| Flag OFF → skip | PASS |
| Flag ON + Preview → migrate | PASS |
| Client Stable + override migrate → disabled | PASS |

## Verdict

**GO** mécanisme d’activation contrôlé.  
**NO GO** activation effective (`PREVIEW_*` restent `false`).
