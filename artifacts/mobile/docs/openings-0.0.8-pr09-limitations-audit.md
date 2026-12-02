# AnyChess 0.0.8 — PR09 limitations audit

Inventaire classé après PR01–PR08. Décisions documentées pour 0.0.8.

## Critique (corrigé dans PR09)

| Sujet | Décision |
|-------|----------|
| Reset multi-lignes masquait toute la session | Projection partielle : conserver A/C, retirer B ; agrégats session ambigus → indisponibles |
| Maîtrise historique comptait plusieurs révisions comme plusieurs lignes | Une entrée par `lineKey` (max `contentRevision` ≤ date) |
| Suite générale : 7 échecs (syncable 20, review, settings, largeRestore) | Adaptations justifiées + stubs ; suite verte |

## Important (corrigé ou durci)

| Sujet | Décision |
|-------|----------|
| Ledger mensuel trop gros | Soft-sharding réel `YYYY-MM.pN.v1` (seuil events **et** octets) ; append incrémental ; découverte interrupt-safe ; migration additive |
| sortIndex perdu via client 0.0.7 | Merge LWW conserve `sortIndex` additive depuis l’enregistrement plus ancien |
| Métadonnées PGN à la réimportation | Restauration **explicite** favoris/tags ; dossier destination utilisateur prioritaire |
| Arbre < 5k nœuds sur corpus précédent | Corpus légal PR09 ≥ 5000 nœuds + multi-racines |
| Merge stats `updatedAt` bruyant | Stabilisation si contenu identique (quota / restore) |

## Acceptable pour 0.0.8

| Sujet | Risque | Note |
|-------|--------|------|
| Concurrence enrichissements sans CRDT | Moyen | LWW + tombstones ; conflits rares documentés |
| Courbe historique avant ledger PR05 | Bas | Afficher partiel / indisponible — ne pas inventer |
| Agrégats session multi-lignes sans durée par ligne | Bas | Afficher N/A plutôt qu’attribuer arbitrairement |
| Perf rendu graphic tree sur très gros graphes | Moyen | Domaine ≤20s build OK ; zoom/pan sans rebuild modèle |
| Annotations après rewrite 0.0.7 | Moyen | Backup annotated PGN + recovery existants |

## Évolution future

- Index secondaire / compaction ledger multi-années
- CRDT enrichissements si multi-appareils intensifs
- Snapshot mastery périodique pour courbes historiques parfaites
- Virtualisation rendu arbre graphique mobile
- Export « sauvegarde compte » distinct du PGN

## Hors périmètre PR09

- Pas de merge auto #147
- Pas de migration Supabase prod
- Pas d’APK Preview généré ici (préparé vc12 + cert historique)
- Pas de modification main / Stable
