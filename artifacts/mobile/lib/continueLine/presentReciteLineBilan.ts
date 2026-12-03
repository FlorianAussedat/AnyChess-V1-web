/**
 * End-of-exercise bilan for « Récite la ligne ».
 * Mirrors review/blind result patterns without writing mastery storage.
 */
import { tMsg } from '../i18n/tMsg.ts';
import { presentAppDialog } from '../ui/appDialogStore.ts';
import {
  formatElapsedMs,
  type ReciteSessionSummary,
} from './reciteTelemetry.ts';

export function reciteBilanMessage(summary: ReciteSessionSummary): string {
  const rate =
    summary.firstTryRatePercent == null
      ? tMsg('openings.reciteNoUserMoves')
      : tMsg('openings.reciteFirstTryRate', {
          percent: summary.firstTryRatePercent,
        });
  const lines = [
    summary.sourceLabel?.trim() || summary.repertoireName.trim(),
    tMsg('openings.reciteExpectedMoves', { count: summary.expectedUserMoves }),
    tMsg('openings.reciteFirstTryCorrect', { count: summary.firstTryCorrect }),
    tMsg('openings.reciteTotalErrors', { count: summary.totalErrors }),
    tMsg('openings.reciteRevealed', { count: summary.revealedCount }),
    rate,
    tMsg('openings.reciteElapsed', {
      time: formatElapsedMs(summary.elapsedMs),
    }),
  ].filter((line) => line.length > 0);
  return lines.join('\n');
}

export function presentReciteLineBilan(options: {
  summary: ReciteSessionSummary;
  onNewLine?: () => void;
  onQuit?: () => void;
  onViewLineProgress?: () => void;
}): void {
  presentAppDialog({
    title: tMsg('openings.lineFinishedTitle'),
    message: reciteBilanMessage(options.summary),
    variant: 'info',
    actions: [
      {
        label: tMsg('openings.newLine'),
        onPress: () => options.onNewLine?.(),
        variant: 'primary',
        testID: 'recite-bilan-new-line',
      },
      ...(options.onViewLineProgress
        ? [
            {
              label: tMsg('openings.viewLineProgress'),
              onPress: () => options.onViewLineProgress?.(),
              variant: 'secondary' as const,
              testID: 'recite-bilan-line-progress',
            },
          ]
        : []),
      {
        label: tMsg('openings.returnToRepertoire'),
        onPress: () => options.onQuit?.(),
        variant: 'secondary',
        testID: 'recite-bilan-quit',
      },
    ],
  });
}
