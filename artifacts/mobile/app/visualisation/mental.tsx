import { useSmartBack } from '@/lib/navigation/useSmartBack';
/**
 * Suivi mental de position — setup + question flow.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, type Href } from 'expo-router';
import { Chess } from 'chess.js';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { ScreenHeader } from '@/components/ScreenHeader';
import { BooleanSettingRow } from '@/components/ui/BooleanSettingRow';
import { OptionChip } from '@/components/ui/OptionChip';
import { AppButton } from '@/components/ui/AppButton';
import { DiscreteSlider } from '@/components/ui/DiscreteSlider';
import { ChessBoard } from '@/components/ChessBoard';
import { ChessAnswerInput } from '@/components/ChessAnswerInput';
import { GameMicButton } from '@/components/game/GameMicButton';
import { NumberedSanRows } from '@/components/moves/NumberedSanRows';
import type { BoardPiece, LastMove } from '@/contexts/GameContext';
import { useBoardSize } from '@/hooks/useBoardSize';
import {
  generateMentalSequenceWithQuestions,
  MentalPositionSession,
  MENTAL_FULL_MOVES_MAX,
  MENTAL_FULL_MOVES_MIN,
  mentalHalfMoveCount,
  toggleMentalPresentation,
  type MentalSnapshot,
} from '@/lib/mentalPosition';
import { sideToMoveLabel } from '@/lib/playMove';
import { OwnedEngine, createOpponentEngine } from '@/lib/engines';
import { sanToVerbal } from '@/lib/chessParser';
import { speechService } from '@/services/SpeechService';
import { useAudioSettings } from '@/hooks/useAudioSettings';
import { usePreferences } from '@/hooks/usePreferences';
import { useTranslation } from '@/hooks/useTranslation';
import { formatSanForDisplay } from '@/lib/chess/notation';
import { renderMentalPrompt } from '@/lib/mentalPosition/renderMentalPrompt.ts';
import { useSpeechInput } from '@/services/SpeechRecognitionService';
import { defaultKeyValueStorage, StorageKeys } from '@/lib/storage';
import { captureOperationStorage } from '@/lib/sqlitePreview/ownerStorageOperation';
import {
  playSynchronizedSequence,
  type SynchronizedSequenceHandle,
} from '@/lib/presentation/synchronizedSequence';
import { usePersistedActivity } from '@/hooks/usePersistedActivity';
import { useActiveSessionBack } from '@/hooks/useActiveSessionBack';

const RECENT_KEY = StorageKeys.mentalRecent.key;

function fenToBoard(fen: string): (BoardPiece | null)[][] {
  return new Chess(fen).board() as (BoardPiece | null)[][];
}

export default function MentalPositionScreen() {
  const colors = useColors();
  const { t, language } = useTranslation();
  const { top: topPad, bottom: bottomPad } = useAppSafeInsets();
  const goBack = useSmartBack();
  const params = useLocalSearchParams<{ sessionId?: string }>();
  const resumeSessionId =
    typeof params.sessionId === 'string' ? params.sessionId : undefined;
  const { soundEnabled } = useAudioSettings();
  const { chessNotation, dictationPace } = usePreferences();
  const boardSize = useBoardSize('wide');

  const sessionRef = useRef(new MentalPositionSession());
  const engineOwnerRef = useRef(new OwnedEngine(() => createOpponentEngine()));
  const sequenceRef = useRef<SynchronizedSequenceHandle | null>(null);
  const [snap, setSnap] = useState<MentalSnapshot>(() => sessionRef.current.snapshot());
  const [fullMoves, setFullMoves] = useState(4);
  const [orientation, setOrientation] = useState<'w' | 'b'>('w');
  const [dictate, setDictate] = useState(true);
  const [showBoard, setShowBoard] = useState(true);
  const [busy, setBusy] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [displayFen, setDisplayFen] = useState<string | null>(null);
  const [lastMove, setLastMove] = useState<LastMove | null>(null);
  const [showRecognizedFlash, setShowRecognizedFlash] = useState(false);

  useEffect(() => {
    setSnap(sessionRef.current.snapshot());
  }, [language]);

  const questioning = snap.phase === 'questioning';
  const showing = snap.phase === 'showing';
  const done = snap.phase === 'done';
  const showBoardPanel = (showing && showBoard) || done;

  type MentalPayload = {
    snapshot: MentalSnapshot;
    fullMoves: number;
  };

  const { sessionId } = usePersistedActivity<MentalPayload>({
    kind: 'mental',
    modeId: 'visualisation',
    resumeSessionId,
    title: t('vision.mental'),
    summary: questioning
      ? `${Math.min(snap.questionIndex + 1, snap.questions.length)}/${snap.questions.length}`
      : '',
    routeFor: (id) => `/visualisation/mental?sessionId=${encodeURIComponent(id)}`,
    enabled: questioning && snap.questions.length > 0,
    revision: `${snap.phase}|${snap.questionIndex}|${snap.score}|${snap.answered}`,
    capture: () => ({
      snapshot: sessionRef.current.snapshot(),
      fullMoves,
    }),
    apply: (payload) => {
      if (!payload?.snapshot) return;
      const next = sessionRef.current.restore(payload.snapshot);
      setFullMoves(payload.fullMoves || fullMoves);
      setOrientation(next.orientation);
      setDictate(next.dictateSequence);
      setShowBoard(next.showBoardDuringSequence);
      setSnap({ ...next });
    },
  });

  const onBack = useActiveSessionBack({
    sessionActive: questioning || showing,
    kind: 'exercice',
    activityId: sessionId,
    onLeave: () => goBack(),
    onNavigateBack: () => goBack(),
    captureHardwareBack: true,
  });

  const sideToMove = useMemo(() => {
    if (!displayFen) return null;
    try {
      return new Chess(displayFen).turn();
    } catch {
      return null;
    }
  }, [displayFen]);

  useEffect(() => {
    const unsub = speechService.onSpeakingChange(setIsSpeaking);
    return () => {
      unsub();
      speechService.stop();
      sequenceRef.current?.cancel();
      engineOwnerRef.current.destroy();
    };
  }, []);

  const cancelPresentation = useCallback(() => {
    sequenceRef.current?.cancel();
    sequenceRef.current = null;
    speechService.cancel('mental');
  }, []);

  const presentSequence = useCallback(
    async (sans: string[]) => {
      cancelPresentation();
      setDisplayFen(showBoard ? new Chess().fen() : null);
      setLastMove(null);

      const game = new Chess();
      const handle = playSynchronizedSequence({
        moves: sans.map((san) => ({
          san,
          verbal: sanToVerbal(san),
        })),
        speak: dictate && soundEnabled,
        pace: dictationPace,
        speakAndWait: (text) => speechService.speakAndWait(text, { flush: false }),
        onBoardMove: (move) => {
          if (!showBoard) return;
          const played = game.move(move.san);
          if (!played) return;
          setDisplayFen(game.fen());
          setLastMove({ from: played.from, to: played.to });
        },
      });
      sequenceRef.current = handle;
      await handle.done;
      return sequenceRef.current === handle;
    },
    [cancelPresentation, dictate, dictationPace, showBoard, soundEnabled],
  );

  const start = useCallback(async () => {
    setBusy(true);
    cancelPresentation();

    try {
      const storage = captureOperationStorage(defaultKeyValueStorage);
      let previousKey: string | null = null;
      try {
        previousKey = await storage.getItem(RECENT_KEY);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('sqlitepreview_')) throw error;
        previousKey = null;
      }

      const engine = engineOwnerRef.current.ensure();
      const { sans, key } = await generateMentalSequenceWithQuestions({
        fullMoves,
        engine,
        previousKey,
      });
      await storage.setItem(RECENT_KEY, key);

      const session = sessionRef.current;
      session.configure({
        orientation,
        showBoardDuringSequence: showBoard,
        dictateSequence: dictate,
      });
      const next = session.loadSequence(sans);
      setSnap(next);
      if (next.phase === 'error') {
        setBusy(false);
        return;
      }

      await presentSequence(sans);

      // If user cancelled / navigated, do not enter questions.
      if (sequenceRef.current == null) {
        setBusy(false);
        return;
      }

      sequenceRef.current = null;
      setDisplayFen(null);
      setLastMove(null);
      const after = session.beginQuestions();
      setSnap({ ...after });
      setBusy(false);
    } catch (err) {
      sessionRef.current.loadSequence([]);
      setSnap({
        ...sessionRef.current.snapshot(),
        phase: 'error',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      setBusy(false);
    }
  }, [
    cancelPresentation,
    dictate,
    fullMoves,
    orientation,
    presentSequence,
    showBoard,
  ]);

  const answer = useCallback((raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const next = sessionRef.current.answer(trimmed);
    setSnap({ ...next });
  }, []);

  const answerRef = useRef(answer);
  useEffect(() => {
    answerRef.current = answer;
  }, [answer]);

  const handleHelp = useCallback(() => {
    sessionRef.current.recordHelp('redictate');
    void (async () => {
      if (!dictate || !soundEnabled) return;
      for (const san of snap.sans) {
        try {
          await speechService.speakAndWait(sanToVerbal(san));
        } catch {
          return;
        }
      }
    })();
    setSnap({ ...sessionRef.current.snapshot() });
  }, [dictate, soundEnabled, snap.sans]);

  const { micActive, isListening, toggleMic, status: micStatus } = useSpeechInput({
    isSpeaking,
    forceOff: !questioning,
    dictation: 'open',
    onTranscript: (t) => {
      setShowRecognizedFlash(true);
      setTimeout(() => setShowRecognizedFlash(false), 900);
      answerRef.current(t);
    },
  });

  useEffect(() => {
    if (done) {
      setDisplayFen(snap.finalFen);
      setLastMove(null);
    }
  }, [done, snap.finalFen]);

  const onToggleDictate = () => {
    const next = toggleMentalPresentation({ dictate, showBoard }, 'dictate');
    if (!next) return;
    setDictate(next.dictate);
    setShowBoard(next.showBoard);
  };

  const onToggleBoard = () => {
    const next = toggleMentalPresentation({ dictate, showBoard }, 'showBoard');
    if (!next) return;
    setDictate(next.dictate);
    setShowBoard(next.showBoard);
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{
        paddingTop: topPad + 12,
        paddingBottom: bottomPad + 24,
        paddingHorizontal: 18,
        gap: 12,
      }}
      keyboardShouldPersistTaps="handled"
      testID="mental-screen"
    >
      <ScreenHeader
        onBack={onBack}
        title={t('vision.mental')}
        showSound
      />

      {snap.phase === 'setup' || snap.phase === 'error' ? (
        <View style={{ gap: 12 }}>
          {snap.errorMessage ? (
            <Text style={{ color: '#c44' }}>{snap.errorMessage}</Text>
          ) : null}

          <DiscreteSlider
            testID="mental-full-moves-slider"
            label={t('blind.fullMoves')}
            valueLabel={String(fullMoves)}
            minimumValue={MENTAL_FULL_MOVES_MIN}
            maximumValue={MENTAL_FULL_MOVES_MAX}
            step={1}
            value={fullMoves}
            onValueChange={setFullMoves}
            leftHint={String(MENTAL_FULL_MOVES_MIN)}
            rightHint={String(MENTAL_FULL_MOVES_MAX)}
            accessibilityLabel={t('a11y.fullMoves')}
          />
          <Text style={{ color: colors.mutedForeground, fontSize: 12, fontFamily: 'Inter_400Regular' }}>
            {t('vision.fullMovesHint', {
              full: fullMoves,
              half: mentalHalfMoveCount(fullMoves),
            })}
          </Text>

          <Text
            style={{
              color: colors.mutedForeground,
              fontFamily: 'Inter_600SemiBold',
              fontSize: 11,
              letterSpacing: 0.5,
            }}
          >
            {t('vision.perspective')}
          </Text>
          <View style={styles.row}>
            {(['w', 'b'] as const).map((c) => (
              <OptionChip
                key={c}
                label={c === 'w' ? t('common.whites') : t('common.blacks')}
                active={orientation === c}
                onPress={() => setOrientation(c)}
              />
            ))}
          </View>

          <BooleanSettingRow
            label={t('vision.dictate')}
            value={dictate}
            onToggle={onToggleDictate}
            activeIcon="volume-high"
            inactiveIcon="volume-mute-outline"
            testID="mental-dictate-toggle"
          />
          <BooleanSettingRow
            label={t('vision.showBoard')}
            value={showBoard}
            onToggle={onToggleBoard}
            activeIcon="eye"
            inactiveIcon="eye-off-outline"
            testID="mental-board-toggle"
          />
          <Text
            style={{
              color: colors.mutedForeground,
              fontSize: 12,
              fontFamily: 'Inter_400Regular',
            }}
            testID="mental-pace-hint"
          >
            {t('settings.dictationPaceHint')}
          </Text>
          <AppButton label={t('common.start')} onPress={start} disabled={busy} testID="mental-start" />
          {busy ? <ActivityIndicator color={colors.primary} /> : null}
        </View>
      ) : null}

      {(showing || done) && snap.sans.length > 0 ? (
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={{ color: colors.mutedForeground, fontSize: 12, marginBottom: 6 }}>
            {t('vision.sequence')}
          </Text>
          <NumberedSanRows sans={snap.sans} testID="mental-sequence-rows" />
        </View>
      ) : null}

      {showBoardPanel && displayFen ? (
        <View
          style={{
            alignItems: 'center',
            alignSelf: 'center',
            width: boardSize,
            gap: 6,
          }}
          testID="mental-board-panel"
        >
          <ChessBoard
            board={fenToBoard(displayFen)}
            lastMove={lastMove}
            isFlipped={orientation === 'b'}
            showCoordinates={false}
            sizeMode="wide"
            size={boardSize}
          />
          {sideToMove ? (
            <Text
              style={{
                color: colors.primary,
                fontFamily: 'Inter_600SemiBold',
                fontSize: 14,
              }}
              testID="mental-side-to-move"
            >
              {sideToMoveLabel(sideToMove)}
            </Text>
          ) : null}
        </View>
      ) : null}

      {questioning && (
        <Text style={{ color: colors.mutedForeground }} testID="mental-question-progress">
          {t('vision.questionProgress', {
            current: Math.min(snap.questionIndex + 1, snap.questions.length),
            total: snap.questions.length,
          })}
        </Text>
      )}

      {questioning && (
        <View style={{ gap: 10 }} testID="mental-question-phase">
          <Pressable
            onPress={handleHelp}
            style={[styles.helpBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
          >
            <Ionicons name="volume-high-outline" size={18} color={colors.foreground} />
            <Text style={{ color: colors.foreground }}>{t('vision.relisten')}</Text>
          </Pressable>
          <Text style={[styles.prompt, { color: colors.foreground }]}>{snap.currentPrompt}</Text>
          {snap.lastFeedback ? (
            <Text
              style={{ color: colors.mutedForeground }}
              testID="mental-neutral-feedback"
            >
              {snap.lastFeedback}
            </Text>
          ) : null}

          <GameMicButton
            showRecognized={showRecognizedFlash}
            isListening={isListening}
            micActive={micActive}
            micMessage={micStatus.message}
            onToggle={toggleMic}
            testID="mental-mic"
          />

          <ChessAnswerInput
            inputType="free-text"
            onSubmit={(raw) => answer(raw)}
            enabled
            persistFocus
            placeholder={t('vision.answerPlaceholder')}
            testID="mental-answer-input"
          />
        </View>
      )}

      {done && (
        <View style={{ gap: 10 }} testID="mental-results">
          <Text
            style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold', fontSize: 18 }}
            testID="mental-final-score"
          >
            {t('vision.finishedScore', {
              score: snap.score,
              total: snap.questions.length,
            })}
            {snap.helpUsed ? t('vision.helpUsed') : ''}
          </Text>
          {snap.answerLog.map((entry, i) => (
            <View
              key={`${entry.question.id}-${i}`}
              style={[
                styles.resultRow,
                {
                  borderColor: entry.correct ? '#3a7' : '#c44',
                  backgroundColor: colors.card,
                },
              ]}
            >
              <Ionicons
                name={entry.correct ? 'checkmark-circle' : 'close-circle'}
                size={22}
                color={entry.correct ? '#3a7' : '#c44'}
              />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ color: colors.foreground }}>
                  {renderMentalPrompt(entry.question, language)}
                </Text>
                <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                  {t('vision.yourAnswer', { answer: entry.userAnswer || '—' })}
                </Text>
                <Text
                  style={{
                    color: entry.correct ? colors.mutedForeground : '#c44',
                    fontSize: 13,
                  }}
                >
                  {t('quiz.expected', {
                    san: formatSanForDisplay(entry.expectedDisplay, chessNotation),
                  })}
                </Text>
              </View>
            </View>
          ))}
          <AppButton label={t('vision.newSequence')} onPress={start} />
          <AppButton label={t('common.return')} variant="secondary" onPress={() => goBack()} />
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  helpBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  card: { borderWidth: 1, borderRadius: 14, padding: 14 },
  prompt: { fontSize: 18, fontFamily: 'Inter_600SemiBold', lineHeight: 26 },
  resultRow: {
    flexDirection: 'row',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    alignItems: 'flex-start',
  },
});
