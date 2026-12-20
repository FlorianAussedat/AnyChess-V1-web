import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { translate, type MessageKey } from '@/lib/i18n/messages';
import { readGuestLanguage, writeGuestLanguage } from '@/lib/sqlitePreview/guestProgress';

export function useGuestCopy() {
  const [language, setLanguage] = useState<'fr' | 'en'>('fr');

  const reload = useCallback(() => {
    void readGuestLanguage().then(setLanguage);
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );

  const t = useCallback((key: MessageKey) => translate(language, key), [language]);

  const setGuestLanguage = useCallback(async (next: 'fr' | 'en') => {
    setLanguage(next);
    await writeGuestLanguage(next);
  }, []);

  return { language, setGuestLanguage, t };
}
