import { useCallback, useRef } from 'react';
import type { BlindSequenceMove } from '@/lib/blind';
import {
  dictationPaceToGapMs,
  preferencesStore,
} from '@/lib/preferences';
import { speechService } from '@/services/SpeechService';

type ProgressHandlers = {
  /** Called with 1-based spoken count after each successful utterance. */
  onSpokenCount?: (spokenCount: number, total: number) => void;
  /** Called once when the last move has been spoken. */
  onComplete?: () => void;
  /** Native TTS failure — sequence stops; do not treat as spoken. */
  onError?: (message: string) => void;
};

/**
 * Blind listen-mode dictation: speak → wait real TTS end → global pace gap → next.
 * TTS errors abort the sequence without advancing progress.
 *
 * Flush before start uses speechService.flushQueue() (notify:false). A notifying
 * cancel would fire BlindSequenceContext onCancel → clearDictationTimer and
 * abort this brand-new run before the first utterance (Pixel silent hang).
 */
export function useBlindDictation() {
  const cancelledRef = useRef(false);
  const runIdRef = useRef(0);

  const clearDictationTimer = useCallback(() => {
    cancelledRef.current = true;
    runIdRef.current += 1;
    speechService.cancel('dictation');
  }, []);

  const speakSequence = useCallback(
    (moves: BlindSequenceMove[], flush = true, handlers: ProgressHandlers = {}) => {
      // Allocate run id first, then clear the engine without notifying onCancel.
      const runId = ++runIdRef.current;
      cancelledRef.current = false;
      if (flush) {
        speechService.flushQueue();
      }
      // Guard against any nested cancel that still flipped the flag.
      if (cancelledRef.current || runId !== runIdRef.current) {
        cancelledRef.current = false;
      }
      const activeRun = runIdRef.current === runId ? runId : ++runIdRef.current;
      cancelledRef.current = false;

      void (async () => {
        const pace = preferencesStore.getPreferences().dictationPace;
        const gapMs = dictationPaceToGapMs(pace);

        for (let i = 0; i < moves.length; i++) {
          if (cancelledRef.current || activeRun !== runIdRef.current) return;
          const verbal = moves[i].verbal?.trim() ?? '';
          if (!verbal) {
            handlers.onError?.('tts-error');
            return;
          }
          try {
            await speechService.speakAndWait(verbal, {
              flush: false,
              ownerId: 'blind-dictation',
              requireAudible: true,
            });
          } catch (err) {
            if (cancelledRef.current || activeRun !== runIdRef.current) return;
            const message = err instanceof Error ? err.message : String(err);
            if (message === 'cancelled') return;
            handlers.onError?.(
              message === 'tts-error' ||
                message === 'voice-muted' ||
                message === 'no-voice'
                ? message
                : 'tts-error',
            );
            return;
          }
          if (cancelledRef.current || activeRun !== runIdRef.current) return;
          handlers.onSpokenCount?.(i + 1, moves.length);
          if (i < moves.length - 1) {
            await new Promise<void>((resolve) => {
              const t = setTimeout(resolve, gapMs);
              const check = setInterval(() => {
                if (cancelledRef.current || activeRun !== runIdRef.current) {
                  clearTimeout(t);
                  clearInterval(check);
                  resolve();
                }
              }, 40);
              setTimeout(() => clearInterval(check), gapMs + 20);
            });
          }
        }
        if (!cancelledRef.current && activeRun === runIdRef.current) {
          handlers.onComplete?.();
        }
      })();
    },
    [],
  );

  return { speakSequence, clearDictationTimer };
}
