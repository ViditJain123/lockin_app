import { Ionicons } from '@expo/vector-icons';
import * as VideoThumbnails from 'expo-video-thumbnails';
import React, { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { Fonts } from '@/constants/Fonts';
import { sliderTick } from '@/lib/haptics';

const BAR_H = 58;
const HANDLE_W = 18;
const FRAMES = 10;
const MIN_GAP_MS = 1000;

interface Props {
  videoUri: string;
  durationMs: number;
  startMs: number;
  endMs: number;
  /** Current playback position, for the playhead */
  positionMs: number;
  width: number;
  /** While a handle moves: show that frame */
  onScrub: (ms: number) => void;
  onChange: (startMs: number, endMs: number) => void;
}

const fmt = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/** Filmstrip with draggable start/end handles, like Instagram's trim tool. */
export default function TrimBar({ videoUri, durationMs, startMs, endMs, positionMs, width, onScrub, onChange }: Props) {
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [range, setRange] = useState({ start: startMs, end: endMs });
  const rangeRef = useRef(range);
  rangeRef.current = range;
  const drag = useRef({ start: 0, end: 0 });
  const [dragging, setDragging] = useState(false);

  useEffect(() => setRange({ start: startMs, end: endMs }), [startMs, endMs]);

  // Filmstrip frames
  useEffect(() => {
    let alive = true;
    if (!durationMs) return;
    (async () => {
      const out: string[] = [];
      for (let i = 0; i < FRAMES; i++) {
        try {
          const t = Math.min(durationMs - 1, ((i + 0.5) / FRAMES) * durationMs);
          const { uri } = await VideoThumbnails.getThumbnailAsync(videoUri, { time: Math.max(0, Math.round(t)), quality: 0.35 });
          out.push(uri);
        } catch {
          out.push('');
        }
        if (!alive) return;
        setThumbs([...out]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [videoUri, durationMs]);

  const track = width - HANDLE_W * 2;
  const toX = (ms: number) => (durationMs ? (ms / durationMs) * track : 0);
  const toMs = (x: number) => Math.min(durationMs, Math.max(0, (x / track) * durationMs));
  const gap = Math.min(MIN_GAP_MS, durationMs);

  const startPan = Gesture.Pan()
    .runOnJS(true)
    .hitSlop({ left: 16, right: 10, top: 10, bottom: 10 })
    .onBegin(() => {
      drag.current.start = toX(rangeRef.current.start);
      setDragging(true);
    })
    .onUpdate((e) => {
      const ms = Math.min(rangeRef.current.end - gap, toMs(drag.current.start + e.translationX));
      setRange((r) => ({ ...r, start: ms }));
      onScrub(ms);
    })
    .onFinalize(() => {
      setDragging(false);
      sliderTick();
      onChange(Math.round(rangeRef.current.start), Math.round(rangeRef.current.end));
    });

  const endPan = Gesture.Pan()
    .runOnJS(true)
    .hitSlop({ left: 10, right: 16, top: 10, bottom: 10 })
    .onBegin(() => {
      drag.current.end = toX(rangeRef.current.end);
      setDragging(true);
    })
    .onUpdate((e) => {
      const ms = Math.max(rangeRef.current.start + gap, toMs(drag.current.end + e.translationX));
      setRange((r) => ({ ...r, end: ms }));
      onScrub(ms);
    })
    .onFinalize(() => {
      setDragging(false);
      sliderTick();
      onChange(Math.round(rangeRef.current.start), Math.round(rangeRef.current.end));
    });

  const left = toX(range.start);
  const right = toX(range.end);
  const playX = toX(Math.min(range.end, Math.max(range.start, positionMs)));

  return (
    <View style={{ width }}>
      <View style={styles.labels}>
        <Text style={styles.selLabel}>{fmt(range.end - range.start)}</Text>
        <Text style={styles.totalLabel}>of {fmt(durationMs)}</Text>
      </View>

      <View style={[styles.bar, { width }]}>
        {/* Filmstrip */}
        <View style={[styles.strip, { left: HANDLE_W, width: track }]}>
          {Array.from({ length: FRAMES }).map((_, i) =>
            thumbs[i] ? (
              <Image key={i} source={{ uri: thumbs[i] }} style={{ width: track / FRAMES, height: BAR_H }} resizeMode="cover" />
            ) : (
              <View key={i} style={{ width: track / FRAMES, height: BAR_H, backgroundColor: '#222' }} />
            )
          )}
        </View>

        {/* Dimmed outside the selection */}
        <View style={[styles.dim, { left: HANDLE_W, width: left }]} />
        <View style={[styles.dim, { left: HANDLE_W + right, width: track - right }]} />

        {/* Selection frame */}
        <View style={[styles.frame, { left: left, width: right - left + HANDLE_W * 2 }]} pointerEvents="none" />

        {/* Playhead */}
        {!dragging && <View style={[styles.playhead, { left: HANDLE_W + playX - 1.5 }]} pointerEvents="none" />}

        <GestureDetector gesture={startPan}>
          <View style={[styles.handle, styles.handleLeft, { left }]}>
            <Ionicons name="chevron-back" size={16} color="#000" />
          </View>
        </GestureDetector>
        <GestureDetector gesture={endPan}>
          <View style={[styles.handle, styles.handleRight, { left: HANDLE_W + right }]}>
            <Ionicons name="chevron-forward" size={16} color="#000" />
          </View>
        </GestureDetector>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  labels: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 10,
  },
  selLabel: {
    fontFamily: Fonts.interBold,
    fontSize: 15,
    color: '#FFFFFF',
  },
  totalLabel: {
    fontFamily: Fonts.interMedium,
    fontSize: 13,
    color: 'rgba(255,255,255,0.6)',
  },
  bar: {
    height: BAR_H,
  },
  strip: {
    position: 'absolute',
    top: 0,
    height: BAR_H,
    flexDirection: 'row',
    borderRadius: 6,
    overflow: 'hidden',
  },
  dim: {
    position: 'absolute',
    top: 0,
    height: BAR_H,
    backgroundColor: 'rgba(0,0,0,0.62)',
  },
  frame: {
    position: 'absolute',
    top: 0,
    height: BAR_H,
    borderTopWidth: 3,
    borderBottomWidth: 3,
    borderColor: '#FFFFFF',
    borderRadius: 8,
  },
  playhead: {
    position: 'absolute',
    top: -4,
    width: 3,
    height: BAR_H + 8,
    borderRadius: 1.5,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 3,
  },
  handle: {
    position: 'absolute',
    top: 0,
    width: HANDLE_W,
    height: BAR_H,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleLeft: {
    borderTopLeftRadius: 8,
    borderBottomLeftRadius: 8,
  },
  handleRight: {
    borderTopRightRadius: 8,
    borderBottomRightRadius: 8,
  },
});
