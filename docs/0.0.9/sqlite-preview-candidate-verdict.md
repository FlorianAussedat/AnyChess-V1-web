# Verdict — compilation d’une candidate Preview SQLite

**Date :** 2026-12-18  
**Branche :** `cursor/sqlite-lot1-atomicity-7282`  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)  
**Base GO infra :** `15130116` (+ campagnes CI suivantes)

Aucune fusion. Aucune activation effective. Aucun bump `versionCode` Preview. Aucune distribution d’APK. Aucune modif base serveur **production** (`zqfxnzwtptepulmgpxhb`).

---

## Campagnes CI (levier GitHub Actions)

| Campagne | Workflow | Objectif | Classification |
| --- | --- | --- | --- |
| Sync RPC isolée | `library-sync-isolated-supabase.yml` | Docker + GoTrue + PostgREST + 2 clients auth réelle | Serveur jetable loopback |
| Upgrade émulateur | `preview-sqlite-upgrade-emulator.yml` | KVM + install/`-r` + matrice certificats | **`simulation_rehearsal`** (≠ Preview distribuée) |
| Harnais Node | job `node-upgrade-harness` | migrate/sync sous flags de test | Simulation flags |

**Distinction certificats (bloquante) :** Preview (`com.anychess.preview`) et Rehearsal (`com.anychess.storage.rehearsal`) ont des empreintes SHA-256 **distinctes**. Une campagne Rehearsal CI **ne peut pas** être présentée comme mise à jour compatible Preview distribuée.

## Résultats effectifs

Les résultats des runs GHA (succès/échec + liens) sont consignés après terminaison CI dans [lot06-ci-infra-campaigns.md](./lot06-ci-infra-campaigns.md).

## Verdict (mise à jour après CI)

| Option | Verdict provisoire avant CI | Verdict après CI |
| --- | --- | --- |
| Candidate Preview **activation SQLite** Pixel | **NO GO** | Voir rapport campagnes |
| Infra isolée via Actions (sans MCP machine Cursor) | **GO technique** (workflows poussés) | Voir rapport campagnes |
| Upgrade **Preview distribuée** réelle | **NO GO** sans APK Preview signée (secret Preview) | Inchangé tant que `upgradeKind != preview_compatible` |

**Rappel :** absence Docker/émulateur sur la machine Cursor n’est plus un arrêt si les workflows Actions tournent et réussissent.
