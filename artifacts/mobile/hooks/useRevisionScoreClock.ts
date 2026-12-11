import { useCallback, type RefObject } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type { RevisionScoreEpisode } from '@/lib/openingScore/episode';

export function useRevisionScoreClock(episode: RefObject<RevisionScoreEpisode | null>) {
  useFocusEffect(useCallback(() => {
    episode.current?.resumeClock();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') episode.current?.resumeClock();
      else episode.current?.pauseClock();
    });
    return () => {
      subscription.remove();
      episode.current?.pauseClock();
    };
  }, [episode]));
}
