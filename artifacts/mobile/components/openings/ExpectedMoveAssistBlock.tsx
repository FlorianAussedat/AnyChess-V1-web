/**
 * Independent expected-move + PGN-comment block for openings assistance.
 *
 * Intentionally separate from end/error action menus so Codex can place it
 * under the board (Play) or under blind notation (Réciter) without changing
 * the assistance contract.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import type { OpeningAssistanceLevel } from '@/lib/openingsAssistance';
import { GameReaderMoveList } from '@/components/gameLibrary/GameReaderMoveList';

const COMMENT_COLLAPSE_LINES = 3;
const COMMENT_LINE_HEIGHT = 19;
const COMMENT_COLLAPSE_MAX_HEIGHT = COMMENT_COLLAPSE_LINES * COMMENT_LINE_HEIGHT;

export type ExpectedMoveAssistBlockProps = {
  level: OpeningAssistanceLevel | null;
  /** Display SAN (already localized by caller). */
  moveLabel: string | null;
  /** Partial hint cue (piece letter / from square). */
  hintCue?: string | null;
  comment: string | null;
  /** Remaining SANs when full line is revealed (next expected first). */
  remainingSans?: readonly string[] | null;
  /**
   * Absolute path SANs for interactive reveal-line navigation (full line).
   * When set with onSeekPly, moves are tappable and seek the board.
   */
  lineSans?: readonly string[] | null;
  /** Index within lineSans of the next expected move at the error (always highlighted). */
  expectedPlyIndex?: number;
  /** Current seek cursor into lineSans (0 = before first move, N = after N moves). */
  seekPly?: number;
  /** Seek within the revealed line — display only, no repertoire mutation. */
  onSeekPly?: (ply: number) => void;
  /** Index to highlight inside remainingSans when not interactive (usually 0). */
  highlightIndex?: number;
  testID?: string;
};

export function ExpectedMoveAssistBlock({
  level,
  moveLabel,
  hintCue = null,
  comment,
  remainingSans = null,
  lineSans = null,
  expectedPlyIndex = 0,
  seekPly,
  onSeekPly,
  highlightIndex = 0,
  testID = 'expected-move-assist-block',
}: ExpectedMoveAssistBlockProps) {
  const colors = useColors();
  const { t } = useTranslation();

  if (!level) return null;

  const title =
    level === 'hint'
      ? t('openings.assistHintTitle')
      : level === 'reveal-move'
        ? t('openings.assistRevealMoveTitle')
        : t('openings.assistRevealLineTitle');

  const interactive =
    level === 'reveal-line' &&
    !!lineSans &&
    lineSans.length > 0 &&
    typeof onSeekPly === 'function';

  return (
    <View
      testID={testID}
      style={[
        styles.wrap,
        {
          backgroundColor: colors.card,
          borderStartColor: colors.primary,
        },
      ]}
    >
      <Text
        style={{
          color: colors.mutedForeground,
          fontFamily: DesignTokens.typography.weightSemiBold,
          fontSize: 12,
        }}
      >
        {title}
      </Text>
      {level === 'hint' && hintCue ? (
        <Text
          testID={`${testID}-cue`}
          style={{
            color: colors.foreground,
            fontFamily: DesignTokens.typography.weightSemiBold,
            fontSize: 18,
          }}
        >
          {hintCue}
        </Text>
      ) : null}
      {moveLabel && level === 'reveal-move' ? (
        <Text
          testID={`${testID}-move`}
          style={{
            color: colors.foreground,
            fontFamily: DesignTokens.typography.weightSemiBold,
            fontSize: 18,
          }}
        >
          {moveLabel}
        </Text>
      ) : null}
      {interactive ? (
        <InteractiveRevealedLine
          sans={lineSans!}
          seekPly={seekPly ?? expectedPlyIndex}
          expectedPlyIndex={expectedPlyIndex}
          onSeekPly={onSeekPly!}
          testID={testID}
        />
      ) : level === 'reveal-line' && remainingSans && remainingSans.length > 0 ? (
        <Text
          testID={`${testID}-line`}
          style={{
            color: colors.foreground,
            fontFamily: DesignTokens.typography.weightRegular,
            fontSize: 14,
            lineHeight: 20,
          }}
        >
          {remainingSans.map((san, i) => {
            const mark = i === highlightIndex;
            return (
              <Text
                key={`${san}-${i}`}
                style={
                  mark
                    ? {
                        color: colors.primary,
                        fontFamily: DesignTokens.typography.weightSemiBold,
                      }
                    : undefined
                }
              >
                {i > 0 ? ' ' : ''}
                {san}
              </Text>
            );
          })}
        </Text>
      ) : null}
      {comment && level !== 'hint' ? (
        <AssistComment key={comment} comment={comment} testID={testID} />
      ) : null}
    </View>
  );
}

function InteractiveRevealedLine({
  sans,
  seekPly,
  expectedPlyIndex,
  onSeekPly,
  testID,
}: {
  sans: readonly string[];
  seekPly: number;
  expectedPlyIndex: number;
  onSeekPly: (ply: number) => void;
  testID: string;
}) {
  // GameReaderMoveList uses 1-based ply for first move; our seekPly is
  // "after N moves" (0 = start). Map accordingly.
  const currentPly = Math.max(0, seekPly);

  return (
    <View testID={`${testID}-interactive-line`}>
      <GameReaderMoveList
        sans={sans}
        currentPly={currentPly}
        onSelectPly={onSeekPly}
        expectedPly={
          expectedPlyIndex >= 0 ? expectedPlyIndex + 1 : null
        }
        testID={`${testID}-moves`}
      />
    </View>
  );
}

/**
 * Collapsible PGN comment.
 * Root cause (Pixel): `numberOfLines` + `onTextLayout` alone often failed to
 * change visible height when toggling — the button label flipped but layout
 * stayed identical. Fix: measure full height, clamp with maxHeight + overflow
 * while collapsed, and clear maxHeight when expanded.
 */
function AssistComment({
  comment,
  testID,
}: {
  comment: string;
  testID: string;
}) {
  const colors = useColors();
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [needsToggle, setNeedsToggle] = useState(false);
  const [measured, setMeasured] = useState(false);
  const measuredKey = useRef('');

  useEffect(() => {
    setExpanded(false);
    setNeedsToggle(false);
    setMeasured(false);
    measuredKey.current = '';
  }, [comment]);

  const onProbeLayout = useCallback(
    (e: LayoutChangeEvent) => {
      if (measuredKey.current === comment && measured) return;
      const h = e.nativeEvent.layout.height;
      if (h <= 0) return;
      measuredKey.current = comment;
      setMeasured(true);
      setNeedsToggle(h > COMMENT_COLLAPSE_MAX_HEIGHT + 1);
    },
    [comment, measured],
  );

  const collapsed = needsToggle && !expanded;

  return (
    <View testID="opening-expected-pgn-comment">
      {/* Invisible full-height probe — multi-paragraph safe */}
      {!measured ? (
        <Text
          style={[
            styles.commentMeasure,
            {
              color: colors.foreground,
              fontSize: 13,
              lineHeight: COMMENT_LINE_HEIGHT,
            },
          ]}
          onLayout={onProbeLayout}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {comment}
        </Text>
      ) : null}
      <Text
        testID={`${testID}-comment`}
        numberOfLines={collapsed ? COMMENT_COLLAPSE_LINES : undefined}
        ellipsizeMode="tail"
        style={{
          color: colors.foreground,
          fontSize: 13,
          lineHeight: COMMENT_LINE_HEIGHT,
          maxHeight: collapsed ? COMMENT_COLLAPSE_MAX_HEIGHT : undefined,
          overflow: 'hidden',
        }}
      >
        {comment}
      </Text>
      {needsToggle ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
          style={{
            minHeight: DesignTokens.minTouchTarget,
            justifyContent: 'center',
          }}
          testID={`${testID}-comment-toggle`}
        >
          <Text style={{ color: colors.primary, fontSize: 13 }}>
            {t(
              expanded ? 'openings.commentCollapse' : 'openings.commentExpand',
            )}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderStartWidth: 3,
    borderRadius: DesignTokens.radius.md,
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 4,
  },
  commentMeasure: {
    position: 'absolute',
    opacity: 0,
    left: 0,
    right: 0,
    zIndex: -1,
  },
});
