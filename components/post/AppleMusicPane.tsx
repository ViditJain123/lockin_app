import { Ionicons } from '@expo/vector-icons';
import * as Linking from 'expo-linking';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { Fonts } from '@/constants/Fonts';
import { T } from '@/constants/Theme';
import {
  appleMusicAuthorize,
  appleMusicAvailable,
  appleMusicStatus,
  appleMusicTopSongs,
  searchAppleMusic,
  type AppleMusicSong,
  type AppleMusicStatus,
} from '@/lib/appleMusic';

interface Props {
  selectedId: string | null;
  loadingId: string | null;
  onPick: (song: AppleMusicSong, status: AppleMusicStatus) => void;
}

/** Apple Music tab of the music picker: connect, browse charts, search. */
export default function AppleMusicPane({ selectedId, loadingId, onPick }: Props) {
  const [status, setStatus] = useState<AppleMusicStatus | null>(null);
  const [query, setQuery] = useState('');
  const [songs, setSongs] = useState<AppleMusicSong[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const token = useRef(0);

  useEffect(() => {
    appleMusicStatus()
      .then(setStatus)
      .catch(() => setStatus({ authorization: 'unknown', canPlayCatalog: false }));
  }, []);

  const authorized = status?.authorization === 'authorized';

  // Charts when the box is empty, search otherwise (debounced)
  useEffect(() => {
    if (!authorized) return;
    const my = ++token.current;
    const term = query.trim();
    const t = setTimeout(
      async () => {
        setBusy(true);
        setError(null);
        try {
          const list = term ? await searchAppleMusic(term, 25) : await appleMusicTopSongs(30);
          if (my === token.current) setSongs(list.filter((s) => s.previewUrl || status?.canPlayCatalog));
        } catch (e) {
          if (my === token.current) {
            setSongs([]);
            setError(
              /developer token|MusicKit|permission/i.test((e as Error)?.message ?? '')
                ? 'Apple Music isn’t set up for this build yet.'
                : 'Couldn’t reach Apple Music. Check your connection.'
            );
          }
        } finally {
          if (my === token.current) setBusy(false);
        }
      },
      term ? 350 : 0
    );
    return () => clearTimeout(t);
  }, [query, authorized]);

  const connect = async () => {
    const auth = await appleMusicAuthorize().catch(() => 'unknown' as const);
    setStatus(await appleMusicStatus().catch(() => ({ authorization: auth, canPlayCatalog: false })));
  };

  if (!appleMusicAvailable()) {
    return <Text style={styles.empty}>Apple Music needs the latest app build.</Text>;
  }
  if (!status) {
    return <ActivityIndicator color={T.inkSoft} style={{ marginTop: 30 }} />;
  }

  if (!authorized) {
    const denied = status.authorization === 'denied' || status.authorization === 'restricted';
    return (
      <View style={styles.connect}>
        <View style={styles.badge}>
          <Ionicons name="logo-apple" size={18} color={T.white} />
          <Text style={styles.badgeText}>Music</Text>
        </View>
        <Text style={styles.connectTitle}>Add songs from Apple Music</Text>
        <Text style={styles.connectBody}>
          Songs play with your story in Lockin Club. Friends with Apple Music hear the full song; everyone else hears a
          preview.
        </Text>
        <Pressable
          onPress={denied ? () => Linking.openSettings() : connect}
          style={styles.connectBtn}
          accessibilityRole="button"
        >
          <Text style={styles.connectBtnText}>{denied ? 'Allow in Settings' : 'Connect Apple Music'}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={{ flexShrink: 1 }}>
      <View style={styles.search}>
        <Ionicons name="search" size={16} color={T.inkMute} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search Apple Music"
          placeholderTextColor={T.inkMute}
          keyboardAppearance="dark"
          autoCorrect={false}
          style={styles.searchInput}
        />
        {busy && <ActivityIndicator size="small" color={T.inkMute} />}
      </View>

      {!status.canPlayCatalog && (
        <Text style={styles.note}>No Apple Music subscription: you’ll hear 30-second previews.</Text>
      )}
      <Text style={styles.note}>Plays with your story in Lockin Club. Not included in saved or shared videos.</Text>

      {error ? (
        <Text style={styles.empty}>{error}</Text>
      ) : (
        <FlatList
          data={songs}
          keyExtractor={(s) => s.id}
          keyboardShouldPersistTaps="handled"
          style={{ flexGrow: 0, flexShrink: 1 }}
          ListHeaderComponent={!query.trim() && songs.length > 0 ? <Text style={styles.section}>Top songs</Text> : null}
          ListEmptyComponent={!busy ? <Text style={styles.empty}>{query.trim() ? 'No songs found.' : 'Search for a song.'}</Text> : null}
          renderItem={({ item: s }) => {
            const active = selectedId === s.id;
            return (
              <Pressable
                onPress={() => onPick(s, status)}
                style={[styles.row, active && styles.rowOn]}
                accessibilityRole="button"
                accessibilityLabel={`${s.title} by ${s.artist}`}
                accessibilityState={{ selected: active }}
              >
                <View style={styles.art}>
                  {s.artworkUrl ? <Image source={{ uri: s.artworkUrl }} style={StyleSheet.absoluteFill} /> : null}
                  {loadingId === s.id && (
                    <View style={styles.artBusy}>
                      <ActivityIndicator color={T.white} size="small" />
                    </View>
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <View style={styles.titleRow}>
                    <Text style={styles.title} numberOfLines={1}>{s.title}</Text>
                    {s.explicit && <Text style={styles.explicit}>E</Text>}
                  </View>
                  <Text style={styles.sub} numberOfLines={1}>{s.artist}</Text>
                </View>
                {active && <Ionicons name="checkmark-circle" size={22} color={T.orange} />}
              </Pressable>
            );
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  connect: { alignItems: 'center', paddingHorizontal: 28, paddingVertical: 28, gap: 10 },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: '#FA2D48',
  },
  badgeText: { fontFamily: Fonts.interBold, fontSize: 15, color: T.white },
  connectTitle: { fontFamily: Fonts.interBold, fontSize: 18, color: T.ink, marginTop: 6 },
  connectBody: { fontFamily: Fonts.interRegular, fontSize: 14, lineHeight: 20, color: T.inkSoft, textAlign: 'center' },
  connectBtn: {
    marginTop: 8,
    height: 46,
    paddingHorizontal: 24,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FA2D48',
  },
  connectBtnText: { fontFamily: Fonts.interBold, fontSize: 15, color: T.white },
  search: {
    marginHorizontal: 16,
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: T.sunk,
  },
  searchInput: { flex: 1, fontFamily: Fonts.interMedium, fontSize: 15, color: T.ink },
  note: { fontFamily: Fonts.interMedium, fontSize: 12, color: T.inkMute, marginHorizontal: 16, marginTop: 8 },
  section: { fontFamily: Fonts.interBold, fontSize: 13, color: T.inkSoft, marginHorizontal: 16, marginTop: 12, marginBottom: 4 },
  empty: { fontFamily: Fonts.interMedium, fontSize: 14, color: T.inkSoft, textAlign: 'center', marginTop: 28, marginHorizontal: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  rowOn: { backgroundColor: 'rgba(255,102,0,0.08)' },
  art: { width: 46, height: 46, borderRadius: 8, overflow: 'hidden', backgroundColor: '#2C2C2C' },
  artBusy: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.45)' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { fontFamily: Fonts.interSemiBold, fontSize: 15, color: T.ink, flexShrink: 1 },
  explicit: {
    fontFamily: Fonts.interBold,
    fontSize: 9,
    color: T.canvas,
    backgroundColor: T.inkSoft,
    paddingHorizontal: 4,
    borderRadius: 3,
    overflow: 'hidden',
  },
  sub: { fontFamily: Fonts.interRegular, fontSize: 13, color: T.inkSoft, marginTop: 2 },
});
