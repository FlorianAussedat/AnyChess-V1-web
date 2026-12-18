# Verdict — candidate Preview SQLite (Pixel)

**Date :** 2026-12-18  
**Branche :** `cursor/sqlite-lot1-atomicity-7282`  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)  
**Tip CI :** `9aa6bb438243d13fa5e92e72fa98f7333e9fb40e`

Aucune fusion. Aucune activation Preview. Aucun bump `versionCode` Preview. Aucune distribution d’APK. Production Supabase (`zqfxnzwtptepulmgpxhb`) intacte.

---

## Campagnes CI — résultats effectifs

| Check | Run | Résultat |
| --- | --- | --- |
| GoTrue + PostgREST library sync smoke | [50248006156](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/50248006156) | **success** — 2 owners, 75 events, auth réelle |
| Certificate matrix (Preview vs Rehearsal) | [50248006082](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/50248006082) | **success** — certificats distincts |
| Node Preview upgrade harness | idem | **success** — flags gated |
| Emulator in-place upgrade (Rehearsal simulation) | idem | **success** — `upgradeKind=simulation_rehearsal` |

Détail : [lot06-ci-infra-campaigns.md](./lot06-ci-infra-campaigns.md)

## Blocages d’infra Cursor — levés via Actions

| Ancien bloqueur machine Cursor | Contournement | Statut |
| --- | --- | --- |
| MCP Supabase refusé | Docker jetable sur Actions | **levé** |
| Docker absent | Runner `ubuntu-latest` | **levé** |
| Émulateur/AVD absent | `android-emulator-runner` + KVM | **levé** (simulation Rehearsal) |

## Verdict argumenté — Pixel

| Option | Verdict | Motif |
| --- | --- | --- |
| Candidate Preview **activation SQLite** sur Pixel | **NO GO** | Flags OFF ; pas d’APK Preview signée `preview_compatible` ; pas de bump/distribution |
| Infra sync RPC isolée (GoTrue/PostgREST) | **GO technique** | Smoke CI vert, prod intacte |
| Upgrade install Preview **distribuée** | **NO GO** | Campagne = `simulation_rehearsal` uniquement (package/cert Rehearsal ≠ Preview) |
| Poursuivre sous gates / préparer candidate désactivée | **GO technique** | Code + preuves CI ; activation réservée à un GO Florian |

**Verdict global Pixel (activation SQLite Preview) : NO GO.**

**GO technique** pour l’infra isolée et la simulation d’upgrade CI — en attente d’un GO explicite pour (1) APK Preview signée `preview_compatible`, (2) activation flags, (3) campagne device Pixel réelle.
