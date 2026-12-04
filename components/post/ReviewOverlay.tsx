import { Ionicons } from '@expo/vector-icons';
import { ResizeMode, Video } from 'expo-av';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Fonts } from '@/constants/Fonts';
import { T } from '@/constants/Theme';
import { RESUME_WINDOW_MS } from '@/lib/config';

interface Props {
  videoUri: string;
  lockedInSeconds: number;
  /** When the user stopped (ms since epoch); the resume window counts from here */
  stoppedAt: number;
  /** False on builds that can't pause (resume button hidden) */
  canResume: boolean;
  busy: 'resume' | 'finish' | null;
  onResume: () => void;
  onFinish: () => void;
}

function fmtClock(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function fmtDuration(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s}s`;
  return `${s}s`;
}

/** Shown right after stopping: preview the timelapse, then resume or finish. */
export default function ReviewOverlay({ videoUri, lockedInSeconds, stoppedAt, canResume, busy, onResume, onFinish }: Props) {
  const insets = useSafeAreaInsets();
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const left = RESUME_WINDOW_MS - (now - stoppedAt);
  const resumeOpen = canResume && left > 0;

  return (
    <Animated.View entering={FadeIn.duration(200)} style={[styles.root, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 16 }]}>
      <View style={styles.head}>
        <Text style={styles.eyebrow}>SESSION PAUSED</Text>
        <Text style={styles.duration}>{fmtDuration(lockedInSeconds)}</Text>
        <Text style={styles.sub}>locked in so far</Text>
      </View>

      <View style={styles.previewWrap}>
        <View style={styles.preview}>
          <Video
            source={{ uri: videoUri }}
            style={StyleSheet.absoluteFill}
            resizeMode={ResizeMode.COVER}
            shouldPlay
            isLooping
            isMuted
          />
        </View>
      </View>

      <View style={styles.actions}>
        {canResume && (
          <Pressable
            onPress={onResume}
            disabled={!resumeOpen || !!busy}
            style={({ pressed }) => [styles.btn, styles.resume, (!resumeOpen || !!busy) && styles.disabled, pressed && { opacity: 0.8 }]}
            accessibilityRole="button"
            accessibilityLabel={resumeOpen ? `Resume. ${fmtClock(left)} left to resume` : 'Resume no longer available'}
          >
            {busy === 'resume' ? (
              <ActivityIndicator color={T.white} />
            ) : (
              <>
                <View style={styles.btnRow}>
                  <Ionicons name="play" size={18} color={T.white} />
                  <Text style={styles.btnText}>Resume</Text>
                </View>
                <Text style={styles.btnSub}>{resumeOpen ? `${fmtClock(left)} left` : 'Window closed'}</Text>
              </>
            )}
          </Pressable>
        )}
        <Pressable
          onPress={onFinish}
          disabled={!!busy}
          style={({ pressed }) => [styles.btn, styles.finish, !!busy && styles.disabled, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
        >
          {busy === 'finish' ? (
            <ActivityIndicator color={T.white} />
          ) : (
            <>
              <View style={styles.btnRow}>
                <Ionicons name="checkmark" size={20} color={T.white} />
                <Text style={styles.btnText}>Finish</Text>
              </View>
              <Text style={styles.btnSub}>Edit & post</Text>
            </>
          )}
        </Pressable>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: T.canvas,
    zIndex: 80,
    paddingHorizontal: 20,
  },
  head: {
    alignItems: 'center',
    marginBottom: 16,
  },
  eyebrow: {
    fontFamily: Fonts.monoSemiBold,
    fontSize: 11,
    letterSpacing: 2,
    color: T.orange,
  },
  duration: {
    fontFamily: Fonts.display,
    fontSize: 44,
    lineHeight: 48,
    color: T.ink,
    marginTop: 4,
  },
  sub: {
    fontFamily: Fonts.medium,
    fontSize: 13,
    color: T.inkSoft,
  },
  previewWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  preview: {
    height: '100%',
    aspectRatio: 9 / 16,
    maxWidth: '100%',
    borderRadius: 24,
    overflow: 'hidden',
    backgroundColor: T.card,
    borderWidth: 1,
    borderColor: T.lineStrong,
  },
  actions: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 20,
  },
  btn: {
    flex: 1,
    height: 66,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resume: {
    backgroundColor: T.cardHi,
    borderWidth: 1,
    borderColor: T.lineStrong,
  },
  finish: {
    backgroundColor: T.orange,
  },
  disabled: {
    opacity: 0.45,
  },
  btnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  btnText: {
    fontFamily: Fonts.bold,
    fontSize: 17,
    color: T.white,
  },
  btnSub: {
    fontFamily: Fonts.monoMedium,
    fontSize: 11,
    color: 'rgba(255,255,255,0.7)',
    marginTop: 2,
  },
});
