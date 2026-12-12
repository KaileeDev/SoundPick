import React, { useEffect } from 'react';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { HomeScreen } from '../screens/HomeScreen';
import { usePlayer } from '../state/PlayerContext';

type MediaEntryParams = { player?: string };

export default function HomeRoute() {
  const { player } = useLocalSearchParams<MediaEntryParams>();
  const navigation = useNavigation<{ setParams: (params: MediaEntryParams) => void }>();
  const { openLyrics, ready, hasLoadedSong } = usePlayer();
  useEffect(() => {
    if (!ready || (player !== 'lyrics' && player !== 'system-media')) return;
    if (player === 'lyrics' || hasLoadedSong) openLyrics();
    navigation.setParams({ player: '' });
  }, [hasLoadedSong, navigation, openLyrics, player, ready]);
  return <HomeScreen />;
}
