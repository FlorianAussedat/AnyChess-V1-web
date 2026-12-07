# Lot 07 — Arbre interactif, connaissances, difficultés et révision ciblée

Branche : `cursor/openings-interactive-tree-01-c3c4`  
Base : `major-update/0.0.8` après merge #192 (`59a48ac`, lot 06 `5fb5887`)  
PR brouillon #193 · Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 08 **non démarré**.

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
| Connaissances | Palette Lot 06 (`visualTokens`) — **barre segmentée** sur branches mixtes ; jamais un nœud entièrement vert si seules certaines lignes sont acquises ; lignes jamais travaillées comptées ; indisponible ≠ inconnu |
| Difficultés | `solid` (succès **sans** assistance, ≥3) / `caution` / `frequent` (SoT FE Lot 06, ≥3 présentations distinctes) / `unknown` |

Légendes toujours visibles (pas couleur seule). Bouton show/hide connaissances **non** réintroduit.

## 3. Recherche & transpositions

- Recherche exacte : nom, dossier, **séquence SAN complète** (FR/EN via `normalizeMoveInputToEnglish`), FEN (sans inventer camp/roque), commentaires → **nœud concerné**.
- Types de résultats traduits ; « … et N autres » si tronqué.
- Transpositions : `positionKey` existant ; chemins multiples sans fusion de sources.
- `selectNode` + expansion active-path pour rendre le hit visible.

## 4. Commentaires

- Fiche nœud : textes consultables + source PGN + lien éditeur.
- `before` → nœud **avant** le coup ; `after` → nœud **après**.
- Identité composite `fileId:pathId:startFen:gameIndex` ; pas de doublons par préfixe partagé.

## 5. Entraînement ciblé

Sélections : toutes les lignes / à consolider / erreurs fréquentes / jamais travaillées / variante explicite.  
Modes **Jouer** et **Réciter** (apprentissage et révision).  
Comptes éligibles distincts learn vs review avant lancement.  
`OpeningSessionScope.lineKeys` fige le périmètre (pas d’élargissement silencieux).  
Attente `openingReviewLineActivationStore.ensureLoaded()` avant construction du pool.  
**Milieu de ligne** : les moteurs démarrent au début — message explicite ; `partialCreditFromJoin` reste `false` tant que non consommé.

## 6. Santé répertoire

Accessible depuis l’arbre (bouton Santé). Diagnostic objectif uniquement.  
**Aucune** suggestion de variantes manquantes. Aucune réécriture auto.

## 7. Performance

`buildForestMovePerformance` : **un** passage sur les événements → index ply → lookup nœuds (pas O(nœuds × événements)).  
`nodeComments` : index path/ply (pas de scans répétés forêt × annotations).

### Mesures (fiabilisation)

| Lignes | Événements | `forestMovePerf` |
|--------|------------|------------------|
| 1 000 | 3 000 | ~6 ms |
| 5 000 | 15 000 | ~44 ms |

(Source : `openingTreeLot07Reliability.test.ts` benches.)

## 8. Tests

- `openingTreeLot07.test.ts`
- `openingTreeLot07Reliability.test.ts` (mixtes, FE, assist, révision PGN, SAN/FEN/comment, scope, santé, benches)
- Typecheck OK ; non-régression lots 02–06 OK

## 9. Maquettes / Codex

- `docs/openings-lot07-arbre-connaissances-mock.png` (barre segmentée 11/20)
- `docs/openings-lot07-recherche-transpositions-revision-mock.png`
- Passation graphique globale → lot 12 (`openings-0.0.8-lot07-codex-handoff.md`)

## 10. Hors scope

Pas de fusion lot 07. Pas d’APK. Pas de lot 08. Pas de Stockfish global.
