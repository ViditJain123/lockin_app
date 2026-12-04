import { Ionicons } from '@expo/vector-icons';
import Slider from '@react-native-community/slider';
import * as DocumentPicker from 'expo-document-picker';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Fonts } from '@/constants/Fonts';
import { MUSIC_TRACKS, type MusicTrack } from '@/constants/MusicLibrary';
import { T } from '@/constants/Theme';
import type { AppleMusicSong, AppleMusicStatus } from '@/lib/appleMusic';
import { optionSelect } from '@/lib/haptics';
import { loadMusic, type MusicHandle } from '@/lib/musicPlayback';

import AppleMusicPane from './AppleMusicPane';
import { importedAsTrack, useMusicStore } from '@/store/useMusicStore';
import { isAppleMusic, type MusicChoice } from '@/store/usePostSessionStore';

interface Props {
  visible: boolean;
  current: MusicChoice | null;
  /** Length of the (trimmed) video, so the segment window matches it */
  clipMs: number;
  onClose: () => void;
  onSelect: (choice: MusicChoice | null) => void;
}

const BARS = 64;

/** Deterministic fake waveform so each track looks distinct */
function waveform(seed: string): number[] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return Array.from({ length: BARS }, (_, i) => {
    h = (h * 1103515245 + 12345) | 0;
    const r = ((h >>> 16) & 0xff) / 255;
    return 0.25 + 0.75 * Math.abs(Math.sin(i * 0.45 + r * 2)) * (0.6 + 0.4 * r);
  });
}

function fmt(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function MusicSheet({ visible, current, clipMs, onClose, onSelect }: Props) {
  const insets = useSafeAreaInsets();
  const imported = useMusicStore((s) => s.imported);
  const importFile = useMusicStore((s) => s.importFile);
  const removeImported = useMusicStore((s) => s.removeImported);
  const [query, setQuery] = useState('');
  const [choice, setChoice] = useState<MusicChoice | null>(current);
  const [trackMs, setTrackMs] = useState(0);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const soundRef = useRef<MusicHandle | null>(null);
  const loadToken = useRef(0);
  const [tab, setTab] = useState<'library' | 'apple'>(isAppleMusic(current) ? 'apple' : 'library');
  // Apple Music without a subscription only has a fixed 30s preview: no segment choice
  const [previewOnly, setPreviewOnly] = useState(false);

  const tracks = useMemo(() => {
    const all = [...imported.map(importedAsTrack), ...MUSIC_TRACKS];
    const q = query.trim().toLowerCase();
    return q ? all.filter((t) => `${t.title} ${t.artist} ${t.mood}`.toLowerCase().includes(q)) : all;
  }, [imported, query]);

  useEffect(() => {
    if (visible) {
      setChoice(current);
      if (current) setTab(isAppleMusic(current) ? 'apple' : 'library');
    } else stopPreview();
  }, [visible]);

  useEffect(() => () => void stopPreview(), []);

  async function stopPreview() {
    loadToken.current++;
    const s = soundRef.current;
    soundRef.current = null;
    if (s) await s.unload();
  }

  async function play(c: MusicChoice) {
    await stopPreview();
    const token = ++loadToken.current;
    setLoading(true);
    try {
      const handle = await loadMusic({
        provider: c.provider,
        source: c.source,
        appleMusicId: c.appleMusic?.id,
        previewUrl: c.appleMusic?.previewUrl,
        startMs: c.startMs,
        volume: c.volume,
      });
      if (token !== loadToken.current) {
        handle.unload();
        return;
      }
      soundRef.current = handle;
      setPreviewOnly(handle.mode === 'preview');
      if (handle.durationMs && !c.appleMusic) setTrackMs(handle.durationMs);
      await handle.restart();
    } catch (e) {
      Alert.alert("Can't play this track", 'Try a different file.');
    } finally {
      if (token === loadToken.current) setLoading(false);
    }
  }

  const pickApple = (song: AppleMusicSong, status: AppleMusicStatus) => {
    optionSelect();
    const c: MusicChoice = {
      provider: 'apple_music',
      trackId: `am:${song.id}`,
      title: song.title,
      artist: song.artist,
      source: song.previewUrl,
      // Start a little in, like Instagram (subscribers can move it)
      startMs: status.canPlayCatalog && song.durationMs > 60_000 ? 30_000 : 0,
      volume: 1,
      appleMusic: {
        id: song.id,
        artworkUrl: song.artworkUrl,
        previewUrl: song.previewUrl,
        url: song.url,
        durationMs: song.durationMs,
      },
    };
    setTrackMs(song.durationMs);
    setChoice(c);
    play(c);
  };

  const pick = (t: MusicTrack) => {
    optionSelect();
    const c: MusicChoice = { provider: 'library', trackId: t.id, title: t.title, artist: t.artist, source: t.source, startMs: 0, volume: choice?.volume ?? 0.9 };
    setTrackMs(t.durationMs);
    setChoice(c);
    play(c);
  };

  const importAudio = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: 'audio/*', copyToCacheDirectory: true, multiple: false });
      if (res.canceled || !res.assets?.[0]) return;
      setImporting(true);
      const a = res.assets[0];
      const track = await importFile(a.uri, a.name ?? 'Imported track');
      pick(track);
    } catch (e) {
      Alert.alert('Import failed', (e as Error)?.message ?? 'Could not import that file.');
    } finally {
      setImporting(false);
    }
  };

  // ── Segment window ──
  const total = trackMs || clipMs;
  const windowFrac = Math.min(1, clipMs / Math.max(1, total));
  const [barW, setBarW] = useState(0);
  const dragStart = useRef(0);
  const segment = Gesture.Pan()
    .runOnJS(true)
    .onBegin(() => {
      dragStart.current = choice?.startMs ?? 0;
    })
    .onUpdate((e) => {
      if (!choice || !barW) return;
      const maxStart = Math.max(0, total - clipMs);
      const ms = Math.min(maxStart, Math.max(0, dragStart.current + (e.translationX / barW) * total));
      setChoice({ ...choice, startMs: Math.round(ms) });
    })
    .onFinalize(() => {
      if (choice) soundRef.current?.seek(choice.startMs);
    });

  const wave = useMemo(() => waveform(choice?.trackId ?? 'x'), [choice?.trackId]);
  const winLeft = choice ? (choice.startMs / Math.max(1, total)) * barW : 0;

  const done = () => {
    stopPreview();
    onSelect(choice);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <GestureHandlerRootView style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
          <View style={styles.grabber} />
          <View style={styles.header}>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button">
              <Text style={styles.cancel}>Cancel</Text>
            </Pressable>
            <Text style={styles.title}>Add music</Text>
            <Pressable onPress={done} hitSlop={10} accessibilityRole="button">
              <Text style={styles.doneText}>Done</Text>
            </Pressable>
          </View>

          <View style={styles.tabs}>
            {(['library', 'apple'] as const).map((t) => (
              <Pressable
                key={t}
                onPress={() => {
                  optionSelect();
                  setTab(t);
                }}
                style={[styles.tab, tab === t && styles.tabOn]}
                accessibilityRole="tab"
                accessibilityState={{ selected: tab === t }}
              >
                {t === 'apple' && <Ionicons name="logo-apple" size={14} color={tab === t ? '#000' : T.inkSoft} />}
                <Text style={[styles.tabText, tab === t && styles.tabTextOn]}>{t === 'library' ? 'Lockin Club' : 'Apple Music'}</Text>
              </Pressable>
            ))}
          </View>

          {tab === 'apple' ? (
            <AppleMusicPane
              selectedId={choice?.appleMusic?.id ?? null}
              loadingId={loading && choice?.appleMusic ? choice.appleMusic.id : null}
              onPick={pickApple}
            />
          ) : (
            <>
            <View style={styles.search}>
              <Ionicons name="search" size={16} color={T.inkMute} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search music"
                placeholderTextColor={T.inkMute}
                keyboardAppearance="dark"
                style={styles.searchInput}
              />
            </View>

            <Pressable onPress={importAudio} style={styles.importRow} accessibilityRole="button">
              <View style={styles.importIcon}>
                {importing ? <ActivityIndicator color={T.white} /> : <Ionicons name="folder-open" size={20} color={T.white} />}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.trackTitle}>Import from Files</Text>
                <Text style={styles.trackSub}>Use an audio file from your phone</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={T.inkMute} />
            </Pressable>

            <FlatList
              data={tracks}
              keyExtractor={(t) => t.id}
              style={styles.list}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item: t }) => {
                const active = choice?.trackId === t.id;
                return (
                  <Pressable
                    onPress={() => pick(t)}
                    onLongPress={
                      t.id.startsWith('imp-')
                        ? () =>
                            Alert.alert('Remove track?', t.title, [
                              { text: 'Cancel', style: 'cancel' },
                              { text: 'Remove', style: 'destructive', onPress: () => removeImported(t.id) },
                            ])
                        : undefined
                    }
                    style={[styles.trackRow, active && styles.trackRowOn]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                  >
                    <View style={[styles.cover, active && { backgroundColor: T.orange }]}>
                      {active && loading ? (
                        <ActivityIndicator color={T.white} size="small" />
                      ) : (
                        <Ionicons name={active ? 'musical-notes' : 'musical-note'} size={18} color={T.white} />
                      )}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.trackTitle} numberOfLines={1}>{t.title}</Text>
                      <Text style={styles.trackSub} numberOfLines={1}>
                        {t.artist} · {t.mood}
                        {t.durationMs ? ` · ${fmt(t.durationMs)}` : ''}
                      </Text>
                    </View>
                    {active && <Ionicons name="checkmark-circle" size={22} color={T.orange} />}
                  </Pressable>
                );
              }}
            />
            </>
          )}

          {choice && (
            <View style={styles.adjust}>
              <View style={styles.adjustHead}>
                <Text style={styles.adjustLabel} numberOfLines={1}>
                  {choice.title} · starts at {fmt(choice.startMs)}
                </Text>
                <Pressable
                  onPress={() => {
                    stopPreview();
                    setChoice(null);
                  }}
                  hitSlop={8}
                  accessibilityRole="button"
                >
                  <Text style={styles.remove}>Remove</Text>
                </Pressable>
              </View>

              {!previewOnly && (
              <GestureDetector gesture={segment}>
                <View style={styles.waveBar} onLayout={(e) => setBarW(e.nativeEvent.layout.width)}>
                  {wave.map((h, i) => (
                    <View key={i} style={[styles.waveTick, { height: `${h * 100}%` }]} />
                  ))}
                  <View style={[styles.window, { left: winLeft, width: Math.max(24, windowFrac * barW) }]} />
                </View>
              </GestureDetector>
              )}
              <Text style={styles.hint}>
                {previewOnly ? 'Apple Music preview · subscribers hear the full song' : 'Drag to choose which part plays'}
              </Text>

              {!isAppleMusic(choice) && (
              <View style={styles.volumeRow}>
                <Ionicons name="volume-low" size={18} color={T.inkSoft} />
                <Slider
                  style={{ flex: 1 }}
                  minimumValue={0}
                  maximumValue={1}
                  value={choice.volume}
                  minimumTrackTintColor={T.orange}
                  maximumTrackTintColor="rgba(255,255,255,0.2)"
                  thumbTintColor={T.white}
                  onSlidingComplete={(v) => {
                    setChoice({ ...choice, volume: v });
                    soundRef.current?.setVolume(v);
                  }}
                />
                <Ionicons name="volume-high" size={18} color={T.inkSoft} />
              </View>
              )}
            </View>
          )}
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  sheet: {
    maxHeight: '86%',
    minHeight: '62%',
    backgroundColor: T.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 8,
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.25)',
    marginBottom: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 8,
  },
  cancel: { fontFamily: Fonts.interMedium, fontSize: 16, color: T.inkSoft },
  title: { fontFamily: Fonts.interBold, fontSize: 17, color: T.ink },
  doneText: { fontFamily: Fonts.interBold, fontSize: 16, color: T.orange },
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
  importRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  importIcon: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: T.sunk,
  },
  list: { flexGrow: 0, flexShrink: 1 },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  trackRowOn: { backgroundColor: 'rgba(255,102,0,0.08)' },
  cover: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2C2C2C',
  },
  trackTitle: { fontFamily: Fonts.interSemiBold, fontSize: 15, color: T.ink },
  trackSub: { fontFamily: Fonts.interRegular, fontSize: 13, color: T.inkSoft, marginTop: 2 },
  adjust: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: T.lineStrong,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  adjustHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, gap: 12 },
  adjustLabel: { flex: 1, fontFamily: Fonts.interSemiBold, fontSize: 13, color: T.ink },
  remove: { fontFamily: Fonts.interSemiBold, fontSize: 13, color: T.bad },
  waveBar: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 10,
    backgroundColor: T.sunk,
    paddingHorizontal: 4,
    overflow: 'hidden',
  },
  waveTick: { width: 2.5, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.55)' },
  window: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 10,
    borderWidth: 3,
    borderColor: T.orange,
    backgroundColor: 'rgba(255,102,0,0.18)',
  },
  tabs: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 6,
    padding: 3,
    borderRadius: 12,
    backgroundColor: T.sunk,
  },
  tab: {
    flex: 1,
    height: 32,
    borderRadius: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  tabOn: { backgroundColor: T.white },
  tabText: { fontFamily: Fonts.interSemiBold, fontSize: 13, color: T.inkSoft },
  tabTextOn: { color: '#000' },
  hint: { fontFamily: Fonts.interMedium, fontSize: 12, color: T.inkMute, marginTop: 6, textAlign: 'center' },
  volumeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 },
});
