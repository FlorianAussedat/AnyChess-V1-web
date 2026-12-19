# Roadmap stockage 0.0.9

Chantier issu des audits Codex et du contre-audit de la PR #240 (`d448c735`, parent `9fb9928d`). Les quatre NO-GO du contre-audit D1–D7 restent en vigueur : pas de compilation Preview expérimentale, pas d’installation Pixel, pas de fusion, pas de reprise SQLite.

Stabilisation ciblée : `docs/0.0.9/vc33-stabilisation-report.md`. La collecte automatique des blocs est désactivée.

## Lots

| Lot | État | Preuve |
| --- | --- | --- |
| D1 diagnostic physique | Code et tests Node. Annexes #240 relues. Bases de score listées. Adaptateur reconstructeur refusé. Qualification Android absente. | `docs/0.0.9/lot-d1-physical-diagnostic.md` |
| D2 sauvegardes | Durabilité, isolation de transfert, rétention bornée des copies internes et du cache de partage. | `docs/0.0.9/lot-d2-backup-durability.md` |
| D3 croissance | Écritures identiques dédupliquées, mesure des blocs. | `docs/0.0.9/lot-d3-storage-growth.md` |
| D4 cycle de vie | Collecte automatique et reprise au démarrage désactivées. Le calcul de plan reste. | `docs/0.0.9/vc33-stabilisation-report.md` |
| D5 synchronisation | Verrou par stockage, reprise après abandon, journal de score isolé. | `docs/0.0.9/lot-d5-sync-reliability.md` |
| D6 tests | Suite Node 3189 réussites, 0 échec, 0 annulation. 67 fichiers hors manifeste : 374 réussites. Qualification Android absente. | `docs/0.0.9/vc33-stabilisation-report.md` |
| D7 SQLite | Préparation seulement. Drapeaux OFF. Armement runtime refusé. | `docs/0.0.9/lot-d7-sqlite-prep.md` |

Rapport pour contre-audit : `docs/0.0.9/storage-chantier-codex-report.md`.

## Bloqueurs

- Pas d’ADB, de Pixel, ni de `/dev/kvm` sur cette machine.
- Pas de compilation APK sans GO après contre-audit.
- Mesures Pixel non inventées.
- Comparateur d’overlay : le faux positif des listes vides est refusé. La recette appareil n’est pas exécutée.

## Hors autorisation

Fusion, compilation Preview, migration Supabase de production, activation SQLite, suppression de données réelles, hausse de quota.
