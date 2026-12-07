# Lot 07 — Arbre interactif, connaissances, difficultés et révision ciblée

Branche : `cursor/openings-interactive-tree-01-c3c4`  
Base : `major-update/0.0.8` après merge #192 (`59a48ac`, lot 06 `5fb5887`)  
PR brouillon · Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 08 **non démarré**.

## 0. Intégration lot 06

- HEAD validé : `5fb5887`
- Typecheck + tests fiabilité OK
- Fusionné → `59a48ac`

## 1. Audit

Voir `openings-0.0.8-lot07-audit.md`.

## 2. Modes de lecture

Indépendants de Liste / Graphique :

| Mode | Affichage |
|------|-----------|
| Standard | Coups, branches, commentaires, transpositions |
| Connaissances | Palette Lot 06 (`visualTokens`) — agrégation lignes complètes ; branches mixtes non peintes « acquises » abusivement |
| Difficultés | `solid` / `caution` / `frequent` (≥3 présentations avec erreur) / `unknown` |

Légendes toujours visibles (pas couleur seule). Bouton show/hide connaissances **non** réintroduit.

## 3. Recherche & transpositions

- Recherche : nom, dossier, SAN, FEN, commentaires (index forêt — pas de reparse à chaque frappe).
- Transpositions : `positionKey` existant ; chemins multiples sans fusion de sources.

## 4. Entraînement ciblé

- Apprentissage : toutes les lignes du nœud (y compris désactivées).
- Révision : activation effective Lot 03 uniquement.
- Début en milieu de ligne → `partialCreditFromJoin`.
- Pas d’élargissement silencieux du périmètre.

## 5. Santé répertoire

Diagnostic objectif (PGN illisible, coup illégal, FEN invalide, doublons, dossier manquant).  
**Aucune** suggestion de variantes manquantes. Aucune réécriture auto.

## 6. Tests / perf

- `openingTreeLot07.test.ts`
- Non-régression arbre PR08/09 + lots 01–06
- Aggregations connaissances / difficulté sur forêt existante

## 7. Maquettes / Codex

- `docs/openings-lot07-arbre-connaissances-mock.png`
- `docs/openings-lot07-recherche-transpositions-revision-mock.png`
- Passation graphique globale → lot 12 (`openings-0.0.8-lot07-codex-handoff.md`)

## 8. Hors scope

Pas de fusion lot 07. Pas d’APK. Pas de lot 08. Pas de Stockfish global.
