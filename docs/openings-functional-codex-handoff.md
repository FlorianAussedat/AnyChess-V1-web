# Passation graphique Codex — ouvertures (fonctionnel livré)

Branche : `cursor/openings-functional-pedagogy-4ccb`  
Base : `major-update/0.0.8`

## Composants à reprendre (esthétique / hiérarchie / scroll / thème Éclipse)

| Zone | Fichier | Contrat à préserver |
|------|---------|---------------------|
| Menu après erreur / fin de ligne (Play) | `components/openings/TheoryDecisionPanel.tsx` + `OpeningExerciseEndActions.tsx` | Actions via `buildOpeningExerciseEndMenu` / `OpeningExerciseEndActionId` |
| Menu fin Réciter | `components/openings/ReciteEndPanel.tsx` | Brancher le même modèle `endActions` (review vs study) |
| Actions d’assistance | `lib/openingExerciseNav/endActions.ts` (`buildAssistanceActions`) | Trois niveaux : hint / reveal-move / reveal-line ; jamais d’auto-révélation |
| Bloc coup attendu + commentaire | `components/openings/ExpectedMoveAssistBlock.tsx` | Indépendant des menus ; placable sous échiquier ou sous notation aveugle |
| Navigation cours | `lib/openingExerciseNav/parkedExercise.ts` (`buildViewCourseHref`) | Round-trip sans duplication de tentative |
| Menu depuis un cours | `buildStudyEndActions` | Masquer « autre variante » si `hasOtherVariant === false` |
| Stratégies de révision | `app/openings/review.tsx` | Plus de chips de longueur ; note mode libre |
| Records | `lib/records/openingTrainingRecords.ts` | Buckets `play` / `recite-line` / `ambiguous` séparés |
| Détail des tentatives | `app/openings/stats-attempt.tsx` | **Problème connu** : fond blanc/gris hors thème Éclipse — harmoniser avec tokens `useColors` / `DesignTokens` sans changer la logique pédagogique |

## Props / états / actions à ne pas casser

- `OpeningAssistanceLevel` : `'hint' | 'reveal-move' | 'reveal-line'`
- `assistArrow` (Play) : flèche départ→arrivée ; Réciter reste aveugle tant que `boardRevealed === false`
- `ParkedOpeningExerciseAttempt.attemptId` : réutiliser à la reprise
- `OPENING_SESSION_LENGTH_FREE = 0` : seule longueur produit
- Analyse cours : `openCourseLineInAnalyzer` (PGN complet + `nodeId`), pas FEN seul
- Stats : `hintsUsed` / `revealedCount` / `fullSolutionRequested` ; `0` ≠ `—`

## Hors scope Codex (déjà livré côté logique)

- Sélection family-balanced + intelligent live
- Indices avant erreur
- Voir le cours / Analyser depuis le lecteur
- Suppression longueurs 5/10/20
- Séparation records par mode
