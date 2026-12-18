# Verdict — candidate Preview SQLite (Pixel)

**Date :** 2026-12-18  
**Branche :** `cursor/sqlite-lot1-atomicity-7282`  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)  
**Qualification V0.0.9 :** depuis `9aa6bb43`  
**Rapport :** [v009-final-qualification.md](./v009-final-qualification.md)

Aucune fusion. Aucune activation Preview. Sources candidate **0.0.9 / vc31** : armement post-install possible, toujours désarmé. Production Supabase (`zqfxnzwtptepulmgpxhb`) intacte.

Les campagnes Rehearsal / CI infra déjà acquises ne sont pas rejouées.

---

## Référence distribuée

Dernière Preview réellement publiée : **0.0.8 vc30** `com.anychess.preview`, certificat historique, classée `preview_compatible`.  
Détail : [v009-preview-vc30-reference.json](./v009-preview-vc30-reference.json).

## Campagnes CI déjà acquises (tip `9aa6bb43`)

| Check | Run | Résultat |
| --- | --- | --- |
| GoTrue + PostgREST library sync smoke | [50248006156](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/50248006156) | **success** — 2 owners, 75 events, auth réelle |
| Certificate matrix (Preview vs Rehearsal) | [50248006082](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/50248006082) | **success** — certificats distincts |
| Node Preview upgrade harness | idem | **success** — flags gated |
| Emulator in-place upgrade (Rehearsal simulation) | idem | **success** — `upgradeKind=simulation_rehearsal` |

Cette campagne émulateur **n’est pas** une mise à jour de la Preview vc30.

## Verdict argumenté

| Option | Verdict | Motif |
| --- | --- | --- |
| Produire la candidate Preview V0.0.9 | **Préparé, non compilé** | Sources 0.0.9 / vc31 ; SHA hors refs trusted ; compile = GO distinct |
| Overlay identité-compatible (package + cert) | **GO documentaire** | Cible définie ; APK non compilée |
| Migration SQLite sur vraie mise à jour Preview | **Prêt côté sources, désarmé** | Chemin réel sans `fixture.02c` ; armement appareil après install, sans nouvelle APK ; activation = GO distinct |
| RPC bibliothèque production | **NO GO** application | Runbook prêt ; sonde lecture seule : RPC absentes |
| Compatibilité vc30 si DDL bibliothèque additif | **GO** | vc30 n’appelle pas ces RPC |
| Compile + test Pixel | **NO GO** | Autorisations listées, aucune accordée |

**Arrêt avant fusion, compilation, activation et écriture Supabase production.**
