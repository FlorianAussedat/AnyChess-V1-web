/**
 * Drag handle for manual sibling reorder (gesture-handler + reanimated).
 * Activates only from the handle so list scroll and taps stay usable.
 * Drop index is resolved on the JS thread with the latest measured frames.
 */
import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { OPENING_DRAG_ROW_FALLBACK } from '@/lib/repertoire/openingDragIndex';

type Props = {
  enabled: boolean;
  siblingCount: number;
  /**
   * Resolve the drop index using the latest measured geometry.
   * Called on the JS thread at gesture end.
   */
  resolveDropIndex: (absoluteY: number, translationY: number) => number;
  onDragStart?: () => void;
  /** Absolute screen Y while dragging — parent can auto-scroll the list. */
  onDragMove?: (absoluteY: number) => void;
  onDragEnd: (toIndex: number) => void;
  testID?: string;
};

export function OpeningReorderHandle({
  enabled,
  siblingCount,
  resolveDropIndex,
  onDragStart,
  onDragMove,
  onDragEnd,
  testID,
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const translateY = useSharedValue(0);
  const dragging = useSharedValue(0);
  const resolveRef = useRef(resolveDropIndex);
  const startRef = useRef(onDragStart);
  const moveRef = useRef(onDragMove);
  const endRef = useRef(onDragEnd);
  useEffect(() => {
    resolveRef.current = resolveDropIndex;
    startRef.current = onDragStart;
    moveRef.current = onDragMove;
    endRef.current = onDragEnd;
  }, [onDragEnd, onDragMove, onDragStart, resolveDropIndex]);

  const finishDrag = (absoluteY: number, translationY: number) => {
    const to = resolveRef.current(absoluteY, translationY);
    endRef.current(to);
  };
  const beginDrag = () => {
    startRef.current?.();
  };
  const moveDrag = (absoluteY: number) => {
    moveRef.current?.(absoluteY);
  };

  const gesture = useMemo(() => {
    if (!enabled || siblingCount < 2) {
      return Gesture.Pan().enabled(false);
    }
    return Gesture.Pan()
      .activeOffsetY([-8, 8])
      .failOffsetX([-24, 24])
      .onBegin(() => {
        dragging.value = 1;
        runOnJS(beginDrag)();
      })
      .onUpdate((event) => {
        translateY.value = event.translationY;
        runOnJS(moveDrag)(event.absoluteY);
      })
      .onEnd((event) => {
        translateY.value = withSpring(0);
        dragging.value = 0;
        runOnJS(finishDrag)(event.absoluteY, event.translationY);
      })
      .onFinalize(() => {
        translateY.value = withSpring(0);
        dragging.value = 0;
      });
  }, [dragging, enabled, siblingCount, translateY]);

  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
    opacity: dragging.value ? 0.95 : 1,
    zIndex: dragging.value ? 20 : 0,
    elevation: dragging.value ? 6 : 0,
  }));

  if (!enabled || siblingCount < 2) return null;

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        style={[
          styles.handle,
          style,
          {
            backgroundColor: colors.secondary,
            borderColor: colors.border,
          },
        ]}
        testID={testID}
        accessibilityRole="adjustable"
        accessibilityLabel={t('openings.dragHandle')}
      >
        <View style={styles.inner}>
          <Ionicons name="reorder-three" size={22} color={colors.mutedForeground} />
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  handle: {
    width: 44,
    height: 44,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inner: { alignItems: 'center', justifyContent: 'center' },
});

export const OPENING_REORDER_ROW_ESTIMATE = OPENING_DRAG_ROW_FALLBACK;
