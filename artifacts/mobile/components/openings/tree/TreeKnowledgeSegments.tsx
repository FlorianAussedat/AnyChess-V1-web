/**
 * Segmented knowledge bar for mixed tree branches.
 * Never paints a mixed node as a solid acquired fill.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { TreeKnowledgeVisual } from '@/lib/openingTree';

export function TreeKnowledgeSegments({
  visual,
  compact,
  caption,
}: {
  visual: TreeKnowledgeVisual;
  compact?: boolean;
  /** Optional « 11 / 20 acquises » caption. */
  caption?: string;
}) {
  if (visual.unavailable) {
    return (
      <View
        style={[styles.wrap, compact && styles.wrapCompact]}
        testID="tree-knowledge-unavailable"
      >
        <View style={[styles.track, { backgroundColor: '#9AA3AF' }]} />
      </View>
    );
  }
  if (!visual.mixed && visual.color) {
    return (
      <View
        style={[styles.wrap, compact && styles.wrapCompact]}
        testID="tree-knowledge-uniform"
      >
        <View style={[styles.track, { backgroundColor: visual.color }]} />
        {caption ? (
          <Text style={styles.caption} numberOfLines={1}>
            {caption}
          </Text>
        ) : null}
      </View>
    );
  }
  return (
    <View
      style={[styles.wrap, compact && styles.wrapCompact]}
      testID="tree-knowledge-mixed"
    >
      <View style={styles.trackRow}>
        {visual.segments.map((seg) => (
          <View
            key={seg.state}
            style={{
              flex: Math.max(0.04, seg.ratio),
              backgroundColor: seg.color,
              height: '100%',
            }}
            testID={`tree-knowledge-seg-${seg.state}`}
          />
        ))}
      </View>
      {caption ? (
        <Text style={styles.caption} numberOfLines={1}>
          {caption}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 2, width: '100%' },
  wrapCompact: { marginTop: 2 },
  track: { height: 4, borderRadius: 2, width: '100%', overflow: 'hidden' },
  trackRow: {
    height: 4,
    borderRadius: 2,
    width: '100%',
    overflow: 'hidden',
    flexDirection: 'row',
  },
  caption: {
    fontSize: 10,
    color: 'rgba(245,247,250,0.92)',
    fontFamily: 'Inter_500Medium',
  },
});
