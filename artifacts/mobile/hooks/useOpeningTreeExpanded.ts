/**
 * Expand/collapse set for the openings tree, restored after a restart.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { LayoutAnimation, Platform, UIManager } from 'react-native';
import {
  loadExpandedFolderIds,
  saveExpandedFolderIds,
} from '@/lib/repertoire/folderTreeExpanded';
import { captureOperationStorage } from '@/lib/sqlitePreview/ownerStorageOperation';
import { defaultKeyValueStorage } from '@/lib/storage/AsyncKeyValueStorage';
import type { KeyValueStorage } from '@/lib/storage/KeyValueStorage';
import { isSqlitePreviewSessionRetired } from '@/lib/sqlitePreview/errors';

function reportTreePersistFailure(error: unknown): void {
  if (isSqlitePreviewSessionRetired(error)) return;
  console.error(error);
}

if (
  Platform.OS === 'android' &&
  typeof UIManager.setLayoutAnimationEnabledExperimental === 'function'
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

function animateTree(): void {
  try {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
  } catch {
    /* LayoutAnimation is unavailable on some web hosts. */
  }
}

export function useOpeningTreeExpanded() {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const hydrated = useRef(false);
  const dirty = useRef(false);
  const storageRef = useRef<KeyValueStorage | null>(null);

  useEffect(() => {
    let cancelled = false;
    try {
      storageRef.current = captureOperationStorage(defaultKeyValueStorage);
    } catch (error) {
      storageRef.current = null;
      reportTreePersistFailure(error);
    }
    void (async () => {
      try {
        const storage = storageRef.current;
        if (!storage) return;
        const ids = await loadExpandedFolderIds(storage);
        if (cancelled) return;
        if (!dirty.current) setExpanded(new Set(ids));
        hydrated.current = true;
      } catch (error) {
        if (!cancelled) reportTreePersistFailure(error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const write = useCallback((next: Set<string>) => {
    if (!hydrated.current && !dirty.current) return;
    const storage = storageRef.current;
    if (!storage) return;
    void saveExpandedFolderIds([...next], storage).catch(reportTreePersistFailure);
  }, []);

  const toggle = useCallback((id: string) => {
    dirty.current = true;
    animateTree();
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      write(next);
      return next;
    });
  }, [write]);

  const expand = useCallback((ids: readonly string[]) => {
    dirty.current = true;
    setExpanded((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const id of ids) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      if (changed) write(next);
      return next;
    });
  }, [write]);

  return { expanded, toggle, expand };
}
