/**
 * Hide comments / board annotations during evaluation exercises so they
 * cannot reveal the expected answer (Récite la ligne, Review drills, …).
 */
export type OpeningRevealContext =
  | 'study'
  | 'annotate'
  | 'recite'
  | 'review'
  | 'learn-play'
  | 'other-exercise';

const HIDDEN: ReadonlySet<OpeningRevealContext> = new Set([
  'recite',
  'review',
  'learn-play',
  'other-exercise',
]);

export function shouldShowOpeningComments(ctx: OpeningRevealContext): boolean {
  return !HIDDEN.has(ctx);
}

export function shouldShowOpeningBoardAnnotations(ctx: OpeningRevealContext): boolean {
  return !HIDDEN.has(ctx);
}
