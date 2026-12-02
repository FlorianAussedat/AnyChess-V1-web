import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useColors } from '@/hooks/useColors';
import { DesignTokens } from '@/constants/designTokens';
import type { OpeningTreeLineRef } from '@/lib/openingTree';
import type { OpeningAdaptiveMasteryState } from '@/lib/openingRevision';
import { adaptiveStateKey } from '@/lib/openingRevision/reconstruct';
import type { OpeningExerciseModeId } from '@/lib/openingStats';
import { openingStatsLineKey } from '@/lib/openingStats/identity';

export type TreeLinePickerMode = 'train' | 'edit' | 'variant';

export function OpeningTreeLinePicker({
  visible,
  lines,
  masteryStates,
  mode,
  pickerMode,
  labels,
  onCancel,
  onConfirm,
}: {
  visible: boolean;
  lines: readonly OpeningTreeLineRef[];
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  mode: OpeningExerciseModeId;
  pickerMode: TreeLinePickerMode;
  labels: {
    title: string;
    search: string;
    confirm: string;
    cancel: string;
    white: string;
    black: string;
    unevaluated: string;
    folder: string;
  };
  onCancel: () => void;
  onConfirm: (selected: OpeningTreeLineRef[]) => void;
}) {
  const colors = useColors();
  const multi = pickerMode === 'train';
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [...lines];
    return lines.filter(
      (l) =>
        l.displayName.toLowerCase().includes(q) ||
        l.folderName.toLowerCase().includes(q) ||
        l.pathSans.join(' ').toLowerCase().includes(q),
    );
  }, [lines, query]);

  const toggle = (key: string) => {
    setSelected((prev) => {
      if (!multi) return new Set([key]);
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const confirm = () => {
    const keys = selected.size > 0 ? selected : null;
    if (!keys || keys.size === 0) return;
    const picked = lines.filter((l) => keys.has(openingStatsLineKey(l.fileId, l.pathId)));
    if (picked.length === 0) return;
    onConfirm(picked);
    setSelected(new Set());
    setQuery('');
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: colors.background, borderColor: colors.border }]}>
          <Text style={[styles.title, { color: colors.foreground }]}>{labels.title}</Text>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={labels.search}
            placeholderTextColor={colors.mutedForeground}
            style={[
              styles.search,
              { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card },
            ]}
            testID="tree-line-picker-search"
          />
          <FlatList
            data={filtered}
            keyExtractor={(item) => openingStatsLineKey(item.fileId, item.pathId)}
            style={{ maxHeight: 360 }}
            renderItem={({ item }) => {
              const key = openingStatsLineKey(item.fileId, item.pathId);
              const active = selected.has(key);
              const state = masteryStates.get(
                adaptiveStateKey(item.fileId, item.pathId, mode, item.contentRevision),
              );
              const mastery =
                state?.scorePercent == null
                  ? labels.unevaluated
                  : `${state.scorePercent}% · ${state.status}`;
              const sideLabel =
                item.side === 'black' ? labels.black : item.side === 'white' ? labels.white : '—';
              return (
                <Pressable
                  onPress={() => toggle(key)}
                  style={[
                    styles.row,
                    {
                      borderColor: active ? colors.primary : colors.border,
                      backgroundColor: active ? colors.card : colors.background,
                    },
                  ]}
                  testID={`tree-line-picker-row-${item.fileId}`}
                >
                  <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={2}>
                    {item.displayName}
                  </Text>
                  <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                    {labels.folder}: {item.folderName} · {sideLabel} · {mastery}
                  </Text>
                </Pressable>
              );
            }}
          />
          <View style={styles.actions}>
            <Pressable
              onPress={() => {
                setSelected(new Set());
                setQuery('');
                onCancel();
              }}
              style={[styles.btn, { borderColor: colors.border }]}
              testID="tree-line-picker-cancel"
            >
              <Text style={{ color: colors.foreground }}>{labels.cancel}</Text>
            </Pressable>
            <Pressable
              onPress={confirm}
              style={[styles.btn, { backgroundColor: colors.primary }]}
              testID="tree-line-picker-confirm"
            >
              <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
                {labels.confirm}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 10,
    maxHeight: '85%',
  },
  title: { fontSize: 17, fontFamily: 'Inter_600SemiBold' },
  search: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: DesignTokens.minTouchTarget,
  },
  row: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
    gap: 4,
    minHeight: DesignTokens.minTouchTarget,
  },
  name: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  actions: { flexDirection: 'row', gap: 10 },
  btn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: DesignTokens.minTouchTarget,
    padding: 10,
  },
});
