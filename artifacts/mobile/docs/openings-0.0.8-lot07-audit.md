# Lot 07 — Audit de l’existant (arbre interactif)

Branche : `cursor/openings-interactive-tree-01-c3c4`  
Base : `major-update/0.0.8` après merge #192 (`59a48ac`, HEAD lot 06 `5fb5887`)  
PR brouillon · Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 08 **non démarré**.

## Synthèse

Fondation PR08/09 solide (`/openings/tree`) : Liste + Graphique, navigation, échiquier, transpositions, filtres de périmètre, fiche nœud, lancement d’entraînement.  
Lot 07 = **productisation pédagogique** (modes Connaissances / Difficultés, tokens Lot 06, activation Lot 03, programme Lot 05, commentaires, recherche, santé, révision ciblée) — **pas** une reconstruction de l’arbre.

Ne pas confondre avec `ManageOpeningTree` (CRUD dossiers).

## Matrice

| Capacité | Statut | Action Lot 07 |
|----------|--------|---------------|
| Liste / Graphique | **EXISTS** | Conserver ; indépendant du mode de lecture |
| Navigation / zoom / board | **EXISTS** | Préserver |
| Indicateurs connaissances | **IMPROVE** | Peindre avec `visualTokens` ; agrégation explicite (pas « acquis » abusif) |
| Agrégations nœud / branche | **EXISTS** / **IMPROVE** | Étendre difficulté + activation + comments |
| Filtres camp / dossier / tags | **EXISTS** | Ajouter connaissances / difficultés / activation / commentaires / transpositions |
| Fiche nœud | **EXISTS** / **IMPROVE** | Enrichir (pas de faux zéros) + CTAs |
| Transpositions | **EXISTS** | Afficher clairement ; pas de fusion auto |
| Recherche globale | **MISSING** → livrer | Nom, dossier, SAN, FEN (index, pas parse à chaque frappe) |
| Commentaires PGN | **MISSING** sur arbre → livrer | Indicateur + consultation avant/après + multi-sources |
| Lecteur PGN | **EXISTS** (handoff study) | Conserver historique vers analyseur |
| Entraînement ciblé | **EXISTS** / **IMPROVE** | Apprentissage vs révision (activation) ; pas d’élargissement silencieux |
| Santé répertoire | **MISSING** → livrer | Diagnostic objectif, aucune suggestion de variantes manquantes |
| Bouton show/hide connaissances | **ABSENT** (volontaire) | Ne pas réintroduire |

## Réutilisation lots 01–06

| Lot | Asset | Usage arbre |
|-----|--------|-------------|
| 01 | `cachedTrainingPathsForPgn`, `positionKey` | Déjà utilisé |
| 02 | Folder sheets | Hors arbre pédagogique |
| 03 | Activation effective | À brancher (filtres + révision ciblée) |
| 04 | Bifurcations / AlternateMoveIndex | Respecter hors périmètre ; transpose arbre déjà là |
| 05 | Programme intelligent | Aligner lancement ciblé |
| 06 | `visualTokens`, pédagogie | Palette SoT couleurs |

## Hors scope

Pas de fusion Lot 07. Pas d’APK. Pas de Lot 08. Pas de Stockfish global. Pas de suggestion de variantes manquantes. Refonte graphique globale → Lot 12.
