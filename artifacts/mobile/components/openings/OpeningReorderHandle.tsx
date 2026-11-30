/**
 * Drag handle for manual sibling reorder (gesture-handler + reanimated).
 * Activates only from the handle so list scroll and taps stay usable.
 */
import React, { useMemo } from 'react';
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

const ROW_ESTIMATE = 72;

type Props = {
  enabled: boolean;
  siblingCount: number;
  siblingIndex: number;
  onDragStart?: () => void;
  /** Absolute screen Y while dragging — parent can auto-scroll the list. */
  onDragMove?: (absoluteY: number) => void;
  onDragEnd: (toIndex: number) => void;
  testID?: string;
};

export function OpeningReorderHandle({
  enabled,
  siblingCount,
  siblingIndex,
  onDragStart,
  onDragMove,
  onDragEnd,
  testID,
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const translateY = useSharedValue(0);
  const dragging = useSharedValue(0);

  const gesture = useMemo(() => {
    if (!enabled || siblingCount < 2) {
      return Gesture.Pan().enabled(false);
    }
    return Gesture.Pan()
      .activeOffsetY([-8, 8])
      .failOffsetX([-24, 24])
      .onBegin(() => {
        dragging.value = 1;
        if (onDragStart) runOnJS(onDragStart)();
      })
      .onUpdate((event) => {
        translateY.value = event.translationY;
        if (onDragMove) runOnJS(onDragMove)(event.absoluteY);
      })
      .onEnd((event) => {
        const delta = Math.round(event.translationY / ROW_ESTIMATE);
        const to = Math.max(0, Math.min(siblingCount - 1, siblingIndex + delta));
        translateY.value = withSpring(0);
        dragging.value = 0;
        runOnJS(onDragEnd)(to);
      })
      .onFinalize(() => {
        translateY.value = withSpring(0);
        dragging.value = 0;
      });
  }, [
    dragging,
    enabled,
    onDragEnd,
    onDragMove,
    onDragStart,
    siblingCount,
    siblingIndex,
    translateY,
  ]);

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
        style={[styles.handle, style, { backgroundColor: colors.secondary }]}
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
    alignItems: 'center',
    justifyContent: 'center',
  },
  inner: { alignItems: 'center', justifyContent: 'center' },
});

export const OPENING_REORDER_ROW_ESTIMATE = ROW_ESTIMATE;
