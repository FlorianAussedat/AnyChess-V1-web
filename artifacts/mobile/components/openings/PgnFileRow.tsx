import React, { useMemo } from 'react';
import { indexPgnGamesLight, formatPgnGameIndexTitle } from '@/lib/gameLibrary/indexPgnGamesLight';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { pgnFileDisplayName, type StoredPgnFile } from '@/lib/repertoire';
import { formatDate } from '@/components/openings/formatDate';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';

type Props = {
  file: StoredPgnFile;
  onTrain?: (file: StoredPgnFile, mode: 'play' | 'continue', gameIndex?: number) => void;
  onOpenDetail: (file: StoredPgnFile) => void;
  onToggleEnabled: (file: StoredPgnFile) => void;
  onRename: (file: StoredPgnFile) => void;
  onMove: (file: StoredPgnFile) => void;
  onDelete: (file: StoredPgnFile) => void;
};

export function PgnFileRow({
  file,
  onOpenDetail,
  onTrain,
  onToggleEnabled,
  onRename,
  onMove,
  onDelete,
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const entries = useMemo(() => indexPgnGamesLight(file.pgnText).entries, [file.pgnText]);
  const name = pgnFileDisplayName(file);
  const warnColor = colors.primary;
  const okColor = colors.masteryAcquired ?? '#53BA90';

  return (
    <View
      style={[
        styles.fileCard,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <View style={styles.fileMain}>
        <Pressable
          onPress={() => onOpenDetail(file)}
          style={styles.fileMain}
          testID={`pgn-file-${file.id}`}
        >
          <View style={styles.fileHeader}>
            <Ionicons
              name={file.summary.parseSucceeded ? 'document-text-outline' : 'warning-outline'}
              size={20}
              color={file.summary.parseSucceeded ? colors.primary : warnColor}
            />
            <Text style={[styles.fileName, { color: colors.foreground }]} numberOfLines={1}>
              {name}
              {file.enabled === false ? ` ${t('openings.disabled')}` : ''}
            </Text>
          </View>
          {file.displayName ? (
            <Text style={[styles.fileMeta, { color: colors.mutedForeground }]}>{file.filename}</Text>
          ) : null}
          <Text style={[styles.fileMeta, { color: colors.mutedForeground }]}>
            {t('openings.gamesCount', { count: file.summary.gameCount })}
            {' · '}
            {t('openings.positionsCount', { count: file.summary.positionCount })}
            {file.summary.errors.length > 0
              ? ` · ${t('openings.errorsCount', { count: file.summary.errors.length })}`
              : ''}
          </Text>
          <Text style={[styles.fileMeta, { color: colors.mutedForeground }]}>
            {t('openings.importedOn', { date: formatDate(file.importedAt) })}
          </Text>
          <Text
            style={[
              styles.fileStatus,
              {
                color: file.summary.parseSucceeded ? okColor : colors.destructive,
              },
            ]}
          >
            {file.summary.parseSucceeded
              ? file.summary.errors.length > 0
                ? t('openings.importPartial')
                : t('openings.importSuccess')
              : t('openings.importFailed')}
          </Text>
        </Pressable>
        {onTrain && file.enabled !== false && file.summary.parseSucceeded ? (
          <View style={styles.trainBlock}>
            {(entries.length > 1 ? entries : [undefined]).map((entry) => (
              <View key={entry?.index ?? 'file'} style={styles.trainGroup}>
                {entry ? (
                  <Text style={{ color: colors.foreground, fontSize: 13 }}>
                    {formatPgnGameIndexTitle(entry)}
                  </Text>
                ) : null}
                <Pressable
                  onPress={() => onTrain(file, 'continue', entry?.index)}
                  accessibilityRole="button"
                  style={styles.trainLink}
                >
                  <Text style={[styles.trainLabel, { color: colors.primary }]}>
                    {t('openings.continueLine')}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => onTrain(file, 'play', entry?.index)}
                  accessibilityRole="button"
                  style={styles.trainLink}
                >
                  <Text style={[styles.trainLabel, { color: colors.primary }]}>
                    {t('openings.playVsRepertoire')}
                  </Text>
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}
      </View>
      <View style={styles.fileActions}>
        <Pressable
          onPress={() => onToggleEnabled(file)}
          hitSlop={8}
          style={styles.iconOnly}
          testID={`toggle-pgn-${file.id}`}
          accessibilityLabel={
            file.enabled === false ? t('a11y.pgnEnable') : t('a11y.pgnDisable')
          }
        >
          <Ionicons
            name={file.enabled === false ? 'eye-off-outline' : 'eye-outline'}
            size={18}
            color={file.enabled === false ? colors.mutedForeground : colors.primary}
          />
        </Pressable>
        <Pressable
          onPress={() => onRename(file)}
          hitSlop={8}
          style={styles.iconOnly}
          testID={`rename-pgn-${file.id}`}
          accessibilityLabel={t('openings.renameDisplayName')}
        >
          <Ionicons name="pencil-outline" size={18} color={colors.mutedForeground} />
        </Pressable>
        <Pressable
          onPress={() => onMove(file)}
          hitSlop={8}
          style={styles.iconOnly}
          testID={`move-pgn-${file.id}`}
          accessibilityLabel={t('openings.moveToFolder')}
        >
          <Ionicons name="folder-outline" size={18} color={colors.mutedForeground} />
        </Pressable>
        <Pressable
          onPress={() => onDelete(file)}
          hitSlop={8}
          style={styles.iconOnly}
          testID={`delete-pgn-${file.id}`}
          accessibilityLabel={t('openings.delete')}
        >
          <Ionicons name="trash-outline" size={18} color={colors.destructive} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fileCard: {
    flexDirection: 'row',
    borderRadius: EclipseFocusTokens.radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    padding: EclipseFocusTokens.spacing.md,
    gap: EclipseFocusTokens.spacing.sm,
  },
  fileMain: {
    flex: 1,
    gap: 3,
  },
  fileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  fileName: {
    flex: 1,
    fontSize: 14,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
  fileMeta: {
    fontSize: 11,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
  },
  fileStatus: {
    fontSize: 12,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
    marginTop: 2,
  },
  trainBlock: { gap: 10, marginTop: 8 },
  trainGroup: { gap: 4 },
  trainLink: {
    minHeight: EclipseFocusTokens.minTouchTarget - 8,
    justifyContent: 'center',
  },
  trainLabel: {
    fontSize: 13,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
  fileActions: {
    justifyContent: 'center',
    gap: 4,
  },
  iconOnly: {
    minWidth: EclipseFocusTokens.minTouchTarget,
    minHeight: EclipseFocusTokens.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
