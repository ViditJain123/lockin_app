import { Ionicons } from '@expo/vector-icons';
import { ResizeMode, Video } from 'expo-av';
import * as Linking from 'expo-linking';
import * as MediaLibrary from 'expo-media-library';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import ClaimScreenTimeModal, { formatMinutes } from '@/components/ClaimScreenTimeModal';
import { Fonts } from '@/constants/Fonts';
import { T } from '@/constants/Theme';
import { INSTAGRAM_APP_ID } from '@/lib/config';
import { buttonPress, optionSelect } from '@/lib/haptics';
import { posthog } from '@/lib/posthog';
import { copyVideoToPasteboard, shareToInstagramStories, supportsVideoCopy } from '@/lib/timelapseModule';
import { useAppLockStore } from '@/store/useAppLockStore';
import { useFriendsStore } from '@/store/useFriendsStore';
import { usePostSessionStore } from '@/store/usePostSessionStore';
import { useVideoGalleryStore } from '@/store/useVideoGalleryStore';

const SHARE_MESSAGE = 'Locked in with Lockin Club 🔒';

export default function SessionShareScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { posted } = useLocalSearchParams<{ posted?: string }>();
  const wasPosted = posted === '1';
  const draft = usePostSessionStore((s) => s.draft);
  const clear = usePostSessionStore((s) => s.clear);
  const story = useFriendsStore((s) => s.myStories.find((m) => m.recordingId === draft?.recordingId));
  const postStory = useFriendsStore((s) => s.postStory);

  const isFullyUnlocked = useAppLockStore((s) => s.isFullyUnlocked);
  const available = useAppLockStore((s) => s.getAvailableScreenTime());
  const canClaim = !isFullyUnlocked && available >= 60;
  const [claimOpen, setClaimOpen] = useState(false);

  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const savedAsset = useRef<MediaLibrary.Asset | null>(null);
  const videoUri = draft?.renderedUri ?? draft?.originalUri ?? '';

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(id);
  }, [toast]);

  const done = () => {
    buttonPress();
    clear();
    try {
      router.dismissAll();
    } catch {
      router.replace('/' as any);
    }
  };

  /** Saves once per screen and reuses the Photos asset (Instagram needs its id) */
  const saveToPhotos = async (): Promise<MediaLibrary.Asset | null> => {
    if (savedAsset.current) return savedAsset.current;
    const { status } = await MediaLibrary.requestPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Allow Photos access', 'Lockin Club needs access to Photos to save your timelapse.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open Settings', onPress: () => Linking.openSettings() },
      ]);
      return null;
    }
    savedAsset.current = await MediaLibrary.createAssetAsync(videoUri);
    return savedAsset.current;
  };

  const run = async (key: string, fn: () => Promise<void>) => {
    if (busy) return;
    optionSelect();
    setBusy(key);
    try {
      await fn();
      posthog.capture('session_shared', { target: key });
    } catch (e) {
      console.warn(`[Share] ${key} failed:`, e);
      Alert.alert('Something went wrong', (e as Error)?.message ?? 'Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const openInstagramLibrary = async () => {
    const asset = await saveToPhotos();
    if (!asset) return;
    const url = `instagram://library?LocalIdentifier=${encodeURIComponent(asset.id)}`;
    if (await Linking.canOpenURL('instagram://app')) await Linking.openURL(url);
    else Alert.alert('Instagram not installed', 'Your timelapse was saved to Photos instead.');
  };

  const actions: { key: string; label: string; icon: React.ReactNode; color: string; onPress: () => void }[] = [
    {
      key: 'instagram_stories',
      label: 'IG Stories',
      color: '#D62976',
      icon: <Ionicons name="logo-instagram" size={26} color="#FFF" />,
      onPress: () =>
        run('instagram_stories', async () => {
          const opened = await shareToInstagramStories(videoUri, INSTAGRAM_APP_ID);
          if (!opened) await openInstagramLibrary();
        }),
    },
    {
      key: 'instagram',
      label: 'IG Post',
      color: '#962FBF',
      icon: <Ionicons name="images-outline" size={24} color="#FFF" />,
      onPress: () => run('instagram', openInstagramLibrary),
    },
    {
      key: 'x',
      label: 'X',
      color: '#000000',
      icon: <Ionicons name="logo-x" size={22} color="#FFF" />,
      // X has no public "post this video" link; its share extension takes the file
      onPress: () => run('x', async () => void (await Share.share({ url: videoUri, message: SHARE_MESSAGE }))),
    },
    {
      key: 'copy',
      label: 'Copy video',
      color: '#2C2C2C',
      icon: <Ionicons name="copy-outline" size={22} color="#FFF" />,
      onPress: () =>
        run('copy', async () => {
          if (!supportsVideoCopy()) throw new Error('Copying videos needs the latest app build.');
          await copyVideoToPasteboard(videoUri);
          setToast('Video copied');
        }),
    },
    {
      key: 'photos',
      label: 'Save',
      color: '#2C2C2C',
      icon: <Ionicons name="download-outline" size={24} color="#FFF" />,
      onPress: () =>
        run('photos', async () => {
          const had = !!savedAsset.current;
          if ((await saveToPhotos()) && !had) setToast('Saved to Photos');
          else if (had) setToast('Already in Photos');
        }),
    },
    {
      key: 'more',
      label: 'More',
      color: '#2C2C2C',
      icon: <Ionicons name="ellipsis-horizontal" size={24} color="#FFF" />,
      onPress: () => run('more', () => Sharing.shareAsync(videoUri, { mimeType: 'video/mp4', UTI: 'public.mpeg-4' })),
    },
  ];

  let status: React.ReactNode = null;
  if (wasPosted) {
    if (!story || story.status === 'uploading') {
      const pct = Math.round((story?.progress ?? 0) * 100);
      status = (
        <View style={styles.statusRow}>
          <ActivityIndicator color={T.orange} size="small" />
          <Text style={styles.statusText}>Posting to your story… {pct > 0 ? `${pct}%` : ''}</Text>
        </View>
      );
    } else if (story.status === 'failed') {
      status = (
        <Pressable
          style={styles.statusRow}
          onPress={() =>
            draft &&
            postStory({
              id: draft.recordingId,
              videoUri,
              durationSeconds: draft.lockedInSeconds,
              tag: draft.tag ?? undefined,
              note: draft.note.trim() || undefined,
              music: useVideoGalleryStore.getState().recordings.find((r) => r.id === draft.recordingId)?.music,
            })
          }
          accessibilityRole="button"
        >
          <Ionicons name="alert-circle" size={18} color={T.bad} />
          <Text style={[styles.statusText, { color: T.bad }]}>Couldn't post. Tap to retry</Text>
        </Pressable>
      );
    } else {
      status = (
        <View style={styles.statusRow}>
          <Ionicons name="checkmark-circle" size={18} color={T.good} />
          <Text style={styles.statusText}>Posted to your story</Text>
        </View>
      );
    }
  } else {
    status = (
      <View style={styles.statusRow}>
        <Ionicons name="checkmark-circle" size={18} color={T.good} />
        <Text style={styles.statusText}>Saved to your profile</Text>
      </View>
    );
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top + 10, paddingBottom: insets.bottom + 12 }]}>
      <StatusBar style="light" />

      <View style={styles.previewWrap}>
        <View style={styles.preview}>
          {!!videoUri && <Video source={{ uri: videoUri }} style={StyleSheet.absoluteFill} resizeMode={ResizeMode.COVER} shouldPlay isLooping />}
        </View>
      </View>

      {status}
      <Text style={styles.heading}>Share your lock-in</Text>

      <View style={styles.grid}>
        {actions.map((a) => (
          <Pressable key={a.key} onPress={a.onPress} disabled={!!busy} style={styles.action} accessibilityRole="button" accessibilityLabel={a.label}>
            <View style={[styles.actionIcon, { backgroundColor: a.color }]}>
              {busy === a.key ? <ActivityIndicator color="#FFF" /> : a.icon}
            </View>
            <Text style={styles.actionLabel} numberOfLines={1}>{a.label}</Text>
          </Pressable>
        ))}
      </View>

      <View style={{ flex: 1 }} />

      {canClaim && (
        <Pressable onPress={() => setClaimOpen(true)} style={styles.claim} accessibilityRole="button">
          <Ionicons name="lock-open" size={16} color={T.yellow} />
          <Text style={styles.claimText}>Claim {formatMinutes(available)} of screen time</Text>
        </Pressable>
      )}
      <Pressable onPress={done} style={({ pressed }) => [styles.done, pressed && { opacity: 0.85 }]} accessibilityRole="button">
        <Text style={styles.doneText}>Done</Text>
      </Pressable>

      {toast && (
        <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(150)} style={[styles.toast, { top: insets.top + 16 }]} pointerEvents="none">
          <Ionicons name="checkmark" size={16} color="#000" />
          <Text style={styles.toastText}>{toast}</Text>
        </Animated.View>
      )}

      <ClaimScreenTimeModal visible={claimOpen} onClose={() => setClaimOpen(false)} source="session_share" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: T.canvas, paddingHorizontal: 20 },
  previewWrap: { flex: 1, maxHeight: '52%', alignItems: 'center' },
  preview: {
    height: '100%',
    aspectRatio: 9 / 16,
    borderRadius: 22,
    overflow: 'hidden',
    backgroundColor: T.card,
    borderWidth: 1,
    borderColor: T.lineStrong,
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 16 },
  statusText: { fontFamily: Fonts.semiBold, fontSize: 14, color: T.ink },
  heading: { fontFamily: Fonts.bold, fontSize: 20, color: T.ink, textAlign: 'center', marginTop: 18, marginBottom: 16 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', rowGap: 16 },
  action: { width: '33.33%', alignItems: 'center', gap: 8 },
  actionIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  actionLabel: { fontFamily: Fonts.semiBold, fontSize: 12.5, color: T.inkSoft },
  claim: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12 },
  claimText: { fontFamily: Fonts.bold, fontSize: 14, color: T.yellow },
  done: { height: 56, borderRadius: 18, backgroundColor: T.orange, alignItems: 'center', justifyContent: 'center' },
  doneText: { fontFamily: Fonts.bold, fontSize: 17, color: T.white },
  toast: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: '#FFF',
  },
  toastText: { fontFamily: Fonts.bold, fontSize: 13, color: '#000' },
});
