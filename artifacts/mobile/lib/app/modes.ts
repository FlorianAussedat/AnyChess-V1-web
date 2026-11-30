/**
 * Shared route / mode identifiers for the main menu and nested hubs.
 * Keep display labels separate so copy can change without breaking routes.
 */
export type MainModeId =
  | 'classic'
  | 'openings'
  | 'blind'
  | 'puzzles'
  | 'visualisation'
  | 'quiz-ouverture'
  | 'parties';

export type VisualisationExerciseId = 'mental' | 'nommer' | 'jouer' | 'records';

export type QuizOuvertureExerciseId = 'quelle';

export type PuzzleExerciseId = 'visual' | 'blind' | 'defends-nulle' | 'finales-theoriques' | 'records';

/**
 * `continue-line` is the stable technical id for the exercise now branded
 * « Récite la ligne » / « Recite the line ». Do not invent a second persisted
 * id that would reattribute historical continue-line anti-repeat keys.
 */
export type OpeningsExerciseId = 'play' | 'continue-line' | 'manage-pgn';
