import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { AVPlaybackStatus, ResizeMode, Video } from 'expo-av';
import * as FileSystem from 'expo-file-system/legacy';
import { useFocusEffect, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DrawEditor, DrawingLayer } from '@/components/post/Drawing';
import MusicSheet from '@/components/post/MusicSheet';
import TextEditorOverlay from '@/components/post/TextEditorOverlay';
import TextSticker from '@/components/post/TextSticker';
import TrashZone from '@/components/post/TrashZone';
import TrimBar from '@/components/post/TrimBar';
import { Fonts } from '@/constants/Fonts';
import { T } from '@/constants/Theme';
import { buttonPress, optionSelect } from '@/lib/haptics';
import { loadMusic, type MusicHandle } from '@/lib/musicPlayback';
import { posthog } from '@/lib/posthog';
import { supportsEditExport } from '@/lib/timelapseModule';
import { renderEdits, rotatedSize } from '@/lib/videoEdits';
import { hasEdits, usePostSessionStore, type TextItem } from '@/store/usePostSessionStore';

const SCREEN_H = Dimensions.get('window').height;
type Mode = 'idle' | 'text' | 'draw' | 'trim';

function newText(): TextItem {
  return {
    id: `t${Date.now()}`,
    text: '',
    x: 0.5,
    y: 0.42,
    scale: 1,
    rotation: 0,
    color: '#FFFFFF',
    background: 'none',
    font: 'classic',
    align: 'center',
    fontSize: 34,
  };
}

/** Deletes a rendered temp video that is no longer referenced */
function dropRender(uri: string | null | undefined, keep: string) {
  if (uri && uri !== keep && uri.includes('/edits/')) FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
}

export default function SessionEditScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const draft = usePostSessionStore((s) => s.draft);
  const edits = usePostSessionStore((s) => s.edits);
  const setEdits = usePostSessionStore((s) => s.setEdits);
  const revertEdits = usePostSessionStore((s) => s.revertEdits);
  const patchDraft = usePostSessionStore((s) => s.patchDraft);
  const clear = usePostSessionStore((s) => s.clear);

  const videoRef = useRef<Video>(null);
  const overlayRef = useRef<View>(null);
  const musicRef = useRef<MusicHandle | null>(null);

  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [natural, setNatural] = useState({ width: 1080, height: 1920 });
  const [durationMs, setDurationMs] = useState(0);
  const [positionMs, setPositionMs] = useState(0);
  const [mode, setMode] = useState<Mode>('idle');
  const [editingText, setEditingText] = useState<TextItem | null>(null);
  const [drag, setDrag] = useState({ active: false, overTrash: false });
  const [musicOpen, setMusicOpen] = useState(false);
  const [rendering, setRendering] = useState(false);
  const scrubbing = useRef(false);

  const trimStart = edits.trimStartMs;
  const trimEnd = edits.trimEndMs ?? durationMs;
  const clipMs = Math.max(0, trimEnd - trimStart);
  const edited = hasEdits(edits);

  // ── Layout: fit the (rotated) video into the stage ──
  const frame = useMemo(() => {
    const eff = rotatedSize(natural, edits.rotation);
    if (!stage.width || !eff.width) return { x: 0, y: 0, width: 0, height: 0 };
    const k = Math.min(stage.width / eff.width, stage.height / eff.height);
    const width = Math.round(eff.width * k);
    const height = Math.round(eff.height * k);
    return { x: (stage.width - width) / 2, y: (stage.height - height) / 2, width, height };
  }, [stage, natural, edits.rotation]);
  const sideways = Math.abs(edits.rotation % 180) === 90;
  const stageTop = insets.top + 6;

  // ── Playback: loop inside the trim range, keep music in step ──
  const restartMusic = useCallback(() => {
    musicRef.current?.restart();
  }, []);

  const looping = useRef(false);
  const focused = useRef(true);
  const loopToStart = useCallback(() => {
    const v = videoRef.current;
    if (!v || looping.current) return;
    // Status updates arrive every 50ms; only one seek at a time
    looping.current = true;
    v.setPositionAsync(usePostSessionStore.getState().edits.trimStartMs, { toleranceMillisBefore: 0, toleranceMillisAfter: 0 })
      .then(() => (focused.current ? v.playAsync() : undefined))
      .catch(() => {})
      .finally(() => {
        looping.current = false;
      });
    if (focused.current) restartMusic();
  }, [restartMusic]);

  // Stays mounted under the save screen: go quiet while it's not on top
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      videoRef.current?.playAsync().catch(() => {});
      musicRef.current?.resume();
      return () => {
        focused.current = false;
        videoRef.current?.pauseAsync().catch(() => {});
        musicRef.current?.pause();
      };
    }, [])
  );

  const onStatus = useCallback(
    (s: AVPlaybackStatus) => {
      if (!s.isLoaded) return;
      if (s.durationMillis && s.durationMillis !== durationMs) setDurationMs(s.durationMillis);
      setPositionMs(s.positionMillis);
      if (scrubbing.current) return;
      const e = usePostSessionStore.getState().edits;
      const end = e.trimEndMs ?? s.durationMillis ?? 0;
      if (s.didJustFinish || (end > 0 && s.positionMillis >= end - 20)) loopToStart();
    },
    [durationMs, loopToStart]
  );

  // Music: (re)load whenever the choice changes; silent while the picker is open
  useEffect(() => {
    let cancelled = false;
    const m = edits.music;
    (async () => {
      const old = musicRef.current;
      musicRef.current = null;
      if (old) await old.unload();
      if (!m || musicOpen) return;
      try {
        const handle = await loadMusic({
          provider: m.provider,
          source: m.source,
          appleMusicId: m.appleMusic?.id,
          previewUrl: m.appleMusic?.previewUrl,
          startMs: m.startMs,
          volume: m.volume,
        });
        if (cancelled) return void handle.unload();
        musicRef.current = handle;
        if (focused.current) loopToStart();
      } catch (e) {
        console.warn('[Edit] music load failed:', e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [edits.music, musicOpen]);

  useEffect(
    () => () => {
      musicRef.current?.unload();
    },
    []
  );

  // Pause playback while a modal tool covers the video
  useEffect(() => {
    if (mode === 'text' || musicOpen) {
      videoRef.current?.pauseAsync().catch(() => {});
      musicRef.current?.pause();
    } else if (mode !== 'trim') {
      videoRef.current?.playAsync().catch(() => {});
      musicRef.current?.resume();
    }
  }, [mode, musicOpen]);

  // ── Tools ──
  const openText = (item?: TextItem) => {
    optionSelect();
    setEditingText(item ?? newText());
    setMode('text');
  };

  const finishText = (item: TextItem) => {
    setEditingText(null);
    setMode('idle');
    setEdits((e) => {
      const rest = e.texts.filter((t) => t.id !== item.id);
      return { ...e, texts: item.text.trim() ? [...rest, { ...item, text: item.text.replace(/\s+$/, '') }] : rest };
    });
  };

  const rotate = () => {
    optionSelect();
    setEdits((e) => ({ ...e, rotation: (e.rotation + 90) % 360 }));
  };

  const revert = () => {
    if (!edited) return;
    buttonPress();
    Alert.alert('Revert all changes?', 'Text, drawings, trim, music and rotation will be removed.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Revert',
        style: 'destructive',
        onPress: () => {
          revertEdits();
          posthog.capture('session_edit_reverted');
          setTimeout(loopToStart, 50);
        },
      },
    ]);
  };

  const leave = () => {
    musicRef.current?.unload();
    dropRender(draft?.renderedUri, draft?.originalUri ?? '');
    clear();
    if (router.canGoBack()) router.back();
    else router.replace('/' as any);
  };

  const close = () => {
    Alert.alert(
      edited ? 'Discard edits?' : 'Leave without posting?',
      'Your timelapse is saved to your profile. You can post it from there later.',
      [
        { text: 'Keep editing', style: 'cancel' },
        { text: edited ? 'Discard' : 'Leave', style: 'destructive', onPress: leave },
      ]
    );
  };

  const next = async () => {
    if (!draft || rendering) return;
    buttonPress();
    setRendering(true);
    try {
      musicRef.current?.pause();
      const uri = await renderEdits({
        originalUri: draft.originalUri,
        durationMs,
        edits,
        overlayRef,
        naturalSize: natural,
      });
      dropRender(draft.renderedUri, uri);
      patchDraft({ renderedUri: uri });
      posthog.capture('session_edit_next', {
        texts: edits.texts.length,
        strokes: edits.strokes.length,
        trimmed: edits.trimStartMs > 0 || edits.trimEndMs !== null,
        rotation: edits.rotation,
        music: edits.music?.trackId ?? null,
      });
      router.push('/session-save' as any);
    } catch (e) {
      console.warn('[Edit] render failed:', e);
      posthog.capture('session_edit_render_failed', { error: (e as Error)?.message ?? String(e) });
      Alert.alert("Couldn't apply your edits", 'Try again, or revert the edits to post the original.', [
        { text: 'OK' },
      ]);
    } finally {
      setRendering(false);
      musicRef.current?.resume();
    }
  };

  if (!draft) {
    return (
      <View style={[styles.root, styles.center]}>
        <Text style={styles.emptyText}>Nothing to edit.</Text>
        <Pressable onPress={() => router.replace('/' as any)} style={styles.nextBtn}>
          <Text style={styles.nextText}>Go home</Text>
        </Pressable>
      </View>
    );
  }

  const showChrome = mode === 'idle' && !drag.active;

  return (
    <View style={styles.root}>
      <StatusBar style="light" />

      {/* Stage */}
      <View
        style={[styles.stage, { top: stageTop, bottom: insets.bottom + 72 }]}
        onLayout={(e: LayoutChangeEvent) => setStage({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
      >
        {frame.width > 0 && (
          <View
            style={{
              position: 'absolute',
              left: frame.x,
              top: frame.y,
              width: frame.width,
              height: frame.height,
              borderRadius: 18,
              overflow: 'hidden',
              backgroundColor: '#111',
            }}
          >
            <Video
              ref={videoRef}
              source={{ uri: draft.originalUri }}
              style={{
                position: 'absolute',
                width: sideways ? frame.height : frame.width,
                height: sideways ? frame.width : frame.height,
                left: sideways ? (frame.width - frame.height) / 2 : 0,
                top: sideways ? (frame.height - frame.width) / 2 : 0,
                transform: [{ rotate: `${edits.rotation}deg` }],
              }}
              resizeMode={ResizeMode.STRETCH}
              shouldPlay
              isMuted
              progressUpdateIntervalMillis={50}
              onPlaybackStatusUpdate={onStatus}
              onReadyForDisplay={(e: any) => {
                const n = e?.naturalSize;
                if (n?.width && n?.height) {
                  const portrait = n.orientation === 'portrait';
                  const w = portrait ? Math.min(n.width, n.height) : n.width;
                  const h = portrait ? Math.max(n.width, n.height) : n.height;
                  setNatural({ width: w, height: h });
                }
              }}
            />

            {/* Tap empty video to add text, like Instagram */}
            {mode === 'idle' && (
              <Pressable style={StyleSheet.absoluteFill} onPress={() => openText()} accessibilityLabel="Add text" />
            )}

            {/* Everything in here is burned into the video */}
            <View ref={overlayRef} collapsable={false} style={StyleSheet.absoluteFill} pointerEvents="box-none">
              <DrawingLayer strokes={edits.strokes} width={frame.width} height={frame.height} />
              {edits.texts
                .filter((t) => t.id !== editingText?.id)
                .map((t) => (
                  <TextSticker
                    key={t.id}
                    item={t}
                    width={frame.width}
                    height={frame.height}
                    trashTop={SCREEN_H - insets.bottom - 150}
                    editable={mode === 'idle'}
                    onChange={(item) => setEdits((e) => ({ ...e, texts: e.texts.map((x) => (x.id === item.id ? item : x)) }))}
                    onEdit={(id) => openText(edits.texts.find((x) => x.id === id))}
                    onDelete={(id) => setEdits((e) => ({ ...e, texts: e.texts.filter((x) => x.id !== id) }))}
                    onDrag={setDrag}
                  />
                ))}
            </View>
          </View>
        )}
      </View>

      {/* Top chrome */}
      {showChrome && (
        <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(100)} style={[styles.top, { top: stageTop + 10 }]} pointerEvents="box-none">
          <Pressable onPress={close} style={styles.roundBtn} hitSlop={6} accessibilityRole="button" accessibilityLabel="Close">
            <Ionicons name="close" size={24} color="#FFF" />
          </Pressable>

          {edited ? (
            <Pressable onPress={revert} style={styles.revert} accessibilityRole="button" accessibilityLabel="Revert all changes">
              <Ionicons name="arrow-undo" size={15} color="#FFF" />
              <Text style={styles.revertText}>Revert</Text>
            </Pressable>
          ) : (
            <View />
          )}

          <View style={styles.tools}>
            <ToolButton label="Text" onPress={() => openText()}>
              <Text style={styles.aa}>Aa</Text>
            </ToolButton>
            <ToolButton label="Music" onPress={() => { optionSelect(); setMusicOpen(true); }}>
              <Ionicons name="musical-notes" size={22} color="#FFF" />
            </ToolButton>
            <ToolButton label="Trim" onPress={() => { optionSelect(); setMode('trim'); }}>
              <Ionicons name="cut" size={22} color="#FFF" />
            </ToolButton>
            <ToolButton label="Draw" onPress={() => { optionSelect(); setMode('draw'); }}>
              <MaterialCommunityIcons name="draw" size={22} color="#FFF" />
            </ToolButton>
            <ToolButton label="Rotate" onPress={rotate}>
              <MaterialCommunityIcons name="phone-rotate-landscape" size={22} color="#FFF" />
            </ToolButton>
          </View>
        </Animated.View>
      )}

      {/* Music pill */}
      {showChrome && edits.music && (
        <Pressable
          onPress={() => setMusicOpen(true)}
          style={[styles.musicPill, { top: stageTop + 64 }]}
          accessibilityRole="button"
          accessibilityLabel={`Music: ${edits.music.title}. Change`}
        >
          <Ionicons name={edits.music.provider === 'apple_music' ? 'logo-apple' : 'musical-note'} size={14} color="#FFF" />
          <Text style={styles.musicText} numberOfLines={1}>
            {edits.music.title} · {edits.music.artist}
          </Text>
        </Pressable>
      )}

      {/* Bottom bar */}
      {showChrome && (
        <View style={[styles.bottom, { paddingBottom: insets.bottom + 10 }]}>
          <Text style={styles.hint}>{supportsEditExport() ? 'Tap the video to add text' : 'Editing needs the latest app build'}</Text>
          <Pressable onPress={next} disabled={rendering} style={styles.nextBtn} accessibilityRole="button">
            <Text style={styles.nextText}>Next</Text>
            <Ionicons name="arrow-forward" size={18} color="#000" />
          </Pressable>
        </View>
      )}

      {drag.active && <TrashZone bottom={insets.bottom + 40} over={drag.overTrash} />}

      {/* Trim */}
      {mode === 'trim' && durationMs > 0 && (
        <Animated.View entering={FadeIn.duration(150)} style={[styles.trimPanel, { paddingBottom: insets.bottom + 12 }]}>
          <TrimBar
            videoUri={draft.originalUri}
            durationMs={durationMs}
            startMs={trimStart}
            endMs={trimEnd}
            positionMs={positionMs}
            width={Dimensions.get('window').width - 32}
            onScrub={(ms) => {
              scrubbing.current = true;
              videoRef.current?.pauseAsync().catch(() => {});
              videoRef.current?.setPositionAsync(ms, { toleranceMillisBefore: 0, toleranceMillisAfter: 0 }).catch(() => {});
            }}
            onChange={(start, end) => {
              scrubbing.current = false;
              setEdits((e) => ({ ...e, trimStartMs: start, trimEndMs: end >= durationMs - 30 ? null : end }));
              setTimeout(loopToStart, 30);
            }}
          />
          <View style={styles.trimActions}>
            <Pressable
              onPress={() => {
                setEdits((e) => ({ ...e, trimStartMs: 0, trimEndMs: null }));
                setTimeout(loopToStart, 30);
              }}
              hitSlop={8}
              accessibilityRole="button"
            >
              <Text style={styles.trimReset}>Reset</Text>
            </Pressable>
            <Pressable onPress={() => setMode('idle')} style={styles.trimDone} accessibilityRole="button">
              <Text style={styles.trimDoneText}>Done</Text>
            </Pressable>
          </View>
        </Animated.View>
      )}

      {/* Draw */}
      {mode === 'draw' && (
        <DrawEditor
          strokes={edits.strokes}
          frame={{ x: frame.x, y: frame.y + stageTop, width: frame.width, height: frame.height }}
          onChange={(strokes) => setEdits((e) => ({ ...e, strokes }))}
          onDone={() => setMode('idle')}
        />
      )}

      {/* Text */}
      {mode === 'text' && editingText && <TextEditorOverlay item={editingText} onDone={finishText} />}

      <MusicSheet
        visible={musicOpen}
        current={edits.music}
        clipMs={clipMs || 15000}
        onClose={() => setMusicOpen(false)}
        onSelect={(music) => setEdits((e) => ({ ...e, music }))}
      />

      {rendering && (
        <View style={styles.rendering}>
          <ActivityIndicator color="#FFF" size="large" />
          <Text style={styles.renderingText}>Applying your edits…</Text>
        </View>
      )}
    </View>
  );
}

function ToolButton({ label, onPress, children }: { label: string; onPress: () => void; children: React.ReactNode }) {
  return (
    <Pressable onPress={onPress} style={styles.tool} hitSlop={4} accessibilityRole="button" accessibilityLabel={label}>
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000',
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  emptyText: {
    fontFamily: Fonts.semiBold,
    fontSize: 16,
    color: T.inkSoft,
  },
  stage: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  top: {
    position: 'absolute',
    left: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    zIndex: 20,
  },
  roundBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  revert: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    marginTop: 3,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  revertText: {
    fontFamily: Fonts.interSemiBold,
    fontSize: 14,
    color: '#FFF',
  },
  tools: {
    gap: 10,
    alignItems: 'center',
  },
  tool: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  aa: {
    fontFamily: Fonts.interBold,
    fontSize: 18,
    color: '#FFF',
  },
  musicPill: {
    position: 'absolute',
    alignSelf: 'center',
    maxWidth: '60%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(0,0,0,0.5)',
    zIndex: 20,
  },
  musicText: {
    fontFamily: Fonts.interSemiBold,
    fontSize: 13,
    color: '#FFF',
    flexShrink: 1,
  },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  hint: {
    fontFamily: Fonts.interMedium,
    fontSize: 13,
    color: 'rgba(255,255,255,0.55)',
    flexShrink: 1,
  },
  nextBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 46,
    paddingHorizontal: 22,
    borderRadius: 23,
    backgroundColor: '#FFF',
  },
  nextText: {
    fontFamily: Fonts.interBold,
    fontSize: 16,
    color: '#000',
  },
  trimPanel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingTop: 16,
    backgroundColor: 'rgba(0,0,0,0.75)',
    zIndex: 30,
  },
  trimActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
  },
  trimReset: {
    fontFamily: Fonts.interSemiBold,
    fontSize: 15,
    color: 'rgba(255,255,255,0.75)',
  },
  trimDone: {
    height: 40,
    paddingHorizontal: 22,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFF',
  },
  trimDoneText: {
    fontFamily: Fonts.interBold,
    fontSize: 15,
    color: '#000',
  },
  rendering: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    backgroundColor: 'rgba(0,0,0,0.6)',
    zIndex: 100,
  },
  renderingText: {
    fontFamily: Fonts.interSemiBold,
    fontSize: 15,
    color: '#FFF',
  },
});
