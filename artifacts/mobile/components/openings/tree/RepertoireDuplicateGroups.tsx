import React, { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { EclipseButton } from '@/components/openings/eclipse/EclipseButton';
import { NameModal } from '@/components/openings/NameModal';
import { confirmAction } from '@/lib/openings/confirmAction';
import {
  pgnFileDisplayName,
  type RepertoireFolder,
  type StoredPgnFile,
} from '@/lib/repertoire';
import {
  describeComparablePgn,
  groupRepertoireDuplicates,
} from '@/lib/openingTree/compareRepertoireDuplicates';

export function RepertoireDuplicateGroups({
  files,
  folders,
  onOpen,
  onRename,
  onDelete,
}: {
  files: readonly StoredPgnFile[];
  folders: readonly RepertoireFolder[];
  onOpen: () => void;
  onRename: (id: string, name: string) => Promise<unknown>;
  onDelete: (id: string) => Promise<unknown>;
}) {
  const colors = useColors();
  const { t } = useTranslation();
  const router = useRouter();
  const [selected, setSelected] = useState<string | null>(null);
  const [edit, setEdit] = useState<StoredPgnFile | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const groups = useMemo(
    () => groupRepertoireDuplicates(files, folders),
    [files, folders],
  );
  const current = groups.find((group) => group.id === selected);
  const source = useMemo(
    () =>
      current?.files.map((file) => ({
        ...describeComparablePgn(file.pgnText),
        side: folders.find((folder) => folder.id === file.folderId)?.side,
      })),
    [current, folders],
  );
  const folderLabel = (file: StoredPgnFile) =>
    folders.find((folder) => folder.id === file.folderId)?.name ?? '—';
  const card = {
    gap: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: colors.card,
  };
  const title = { color: colors.foreground, fontFamily: 'Inter_600SemiBold' };
  const secondary = { color: colors.mutedForeground, fontSize: 13 };

  return (
    <View style={{ gap: 10 }} testID="repertoire-duplicate-groups">
      {error ? (
        <Text style={{ color: colors.destructive }}>{error}</Text>
      ) : null}
      {current ? (
        <>
          <View style={card}>
            <Text style={title}>{t('openings.lot12dCompare')}</Text>
            <Text style={secondary}>
              {t(
                current.kind === 'exact'
                  ? 'openings.lot12dExact'
                  : 'openings.lot12dSimilar',
              )}
            </Text>
            {(
              [
                ['positions', 'openings.lot12dPosition'],
                ['mainLines', 'openings.lot12dMoves'],
                ['variations', 'openings.lot12dVariants'],
                ['comments', 'openings.lot12dComments'],
                ['annotations', 'openings.lot12dAnnotations'],
                ['side', 'openings.lot12dSide'],
              ] as const
            ).map(([key, label]) => (
              <Text key={key} style={secondary}>
                {t(label)} ·{' '}
                {t(
                  source?.every(
                    (item) =>
                      JSON.stringify(item[key]) ===
                      JSON.stringify(source[0]?.[key]),
                  )
                    ? 'openings.lot12dSame'
                    : 'openings.lot12dDifferent',
                )}
              </Text>
            ))}
          </View>
          {current.files.map((file) => (
            <View style={card} key={file.id}>
              <Text style={title}>{pgnFileDisplayName(file)}</Text>
              <Text style={secondary}>{folderLabel(file)}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                <Pressable
                  accessibilityRole="button"
                  style={{ minHeight: 44, justifyContent: 'center' }}
                  onPress={() => {
                    onOpen();
                    router.push(
                      `/openings/study?fileId=${encodeURIComponent(file.id)}` as Href,
                    );
                  }}
                >
                  <Text style={{ color: colors.primary }}>
                    {t('openings.viewCourse')}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  style={{ minHeight: 44, justifyContent: 'center' }}
                  onPress={() => {
                    setEdit(file);
                    setName(pgnFileDisplayName(file));
                    setError(null);
                  }}
                >
                  <Text style={title}>{t('openings.lot12dRename')}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  style={{ minHeight: 44, justifyContent: 'center' }}
                  onPress={() =>
                    confirmAction(
                      t('openings.deleteFileTitle'),
                      t('openings.deleteFileBody', {
                        name: `${pgnFileDisplayName(file)} · ${file.filename} · ${folderLabel(file)}`,
                      }),
                      () => {
                        setBusy(true);
                        void onDelete(file.id)
                          .catch(() =>
                            setError(t('openings.lot12dDuplicateError')),
                          )
                          .finally(() => setBusy(false));
                      },
                      { destructive: true, confirmLabel: t('openings.delete') },
                    )
                  }
                >
                  <Text style={{ color: colors.destructive }}>
                    {t('openings.delete')}
                  </Text>
                </Pressable>
              </View>
            </View>
          ))}
          <EclipseButton
            label={t('openings.lot12dKeepBoth')}
            onPress={() => setSelected(null)}
          />
          <EclipseButton
            variant="secondary"
            label={t('common.back')}
            onPress={() => setSelected(null)}
          />
        </>
      ) : (
        groups.map((group) => (
          <View key={group.id} style={card}>
            <Text style={title}>
              {t(
                group.kind === 'exact'
                  ? 'openings.lot12dExact'
                  : 'openings.lot12dSimilar',
              )}
            </Text>
            {group.files.map((file) => (
              <Text key={file.id} style={secondary}>
                {pgnFileDisplayName(file)} · {folderLabel(file)}
              </Text>
            ))}
            <EclipseButton
              variant="secondary"
              label={t('openings.lot12dCompare')}
              onPress={() => {
                setError(null);
                setSelected(group.id);
              }}
            />
          </View>
        ))
      )}
      <NameModal
        visible={!!edit}
        title={t('openings.lot12dRename')}
        placeholder={t('openings.newPgnNamePlaceholder')}
        value={name}
        onChangeText={setName}
        onCancel={() => {
          setEdit(null);
          setError(null);
        }}
        busy={busy}
        error={error}
        submitLabel={t('common.confirm')}
        onSubmit={() => {
          if (!edit || !name.trim()) return;
          setBusy(true);
          void onRename(edit.id, name.trim())
            .then(() => setEdit(null))
            .catch(() => setError(t('openings.lot12dDuplicateError')))
            .finally(() => setBusy(false));
        }}
      />
    </View>
  );
}
