# Qualification mise à jour Preview → SQLite (harnais Node)

**Date :** 2026-12-18  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)  
**Suite :** `previewUpgradeQualification.test.ts`

Aucune APK. Aucune install Pixel. Simulation d’upgrade en place sous flags de test.

---

## Scénario prouvé

1. Bibliothèque KV produit-shaped (5 PGN) + préférences  
2. Migration coupée à `before_publish` → reste `async_v1`, source intacte  
3. Reprise via `maybeMigratePreviewLibrary` → `sqlite_v1`  
4. Nouvelles écritures (Lot 03 import) après upgrade  
5. Sync paginée : interrupt offline puis reprise  
6. Source KV toujours présente ; backup `.anychess` après écritures  

## Compatibilité vérifiée dans le scénario

| Domaine | Résultat |
| --- | --- |
| Conservation parties pré-migration | PASS |
| Préférences KV | PASS |
| Import post-migration | PASS |
| Sync interrupt/resume | PASS |
| Backup workspace | PASS |
| Retour arrière sources | PASS (KV non effacé) |

## Limites

- Pas d’upgrade sur APK Preview réelle (interdit sans GO).  
- Remote sync = Memory (pas Supabase prod).  
- Sceau fixture Lab requis pour le chemin isolé.

## Verdict étape

**GO technique** harnais de qualification Node.  
**NO GO** campagne Pixel / candidate compilée sans GO Florian.
