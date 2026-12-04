import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { Fonts } from '@/constants/Fonts';
import { optionSelect } from '@/lib/haptics';
import type { BrushKind, Stroke } from '@/store/usePostSessionStore';

import ColorRow from './ColorRow';
import VerticalSlider from './VerticalSlider';

type Pt = { x: number; y: number };

/** Smooth path through the points (midpoint quadratic curves). */
function toPath(points: Pt[], w: number, h: number): string {
  if (points.length === 0) return '';
  const p = points.map((q) => ({ x: q.x * w, y: q.y * h }));
  if (p.length === 1) return `M ${p[0].x} ${p[0].y} L ${p[0].x + 0.1} ${p[0].y + 0.1}`;
  let d = `M ${p[0].x} ${p[0].y}`;
  for (let i = 1; i < p.length - 1; i++) {
    const mx = (p[i].x + p[i + 1].x) / 2;
    const my = (p[i].y + p[i + 1].y) / 2;
    d += ` Q ${p[i].x} ${p[i].y} ${mx} ${my}`;
  }
  const last = p[p.length - 1];
  return `${d} L ${last.x} ${last.y}`;
}

function StrokePath({ stroke, w, h }: { stroke: Stroke; w: number; h: number }) {
  const d = toPath(stroke.points, w, h);
  const common = { d, fill: 'none', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  if (stroke.kind === 'neon') {
    return (
      <>
        <Path {...common} stroke={stroke.color} strokeOpacity={0.45} strokeWidth={stroke.width * 2.6} />
        <Path {...common} stroke={stroke.color} strokeWidth={stroke.width * 1.3} />
        <Path {...common} stroke="#FFFFFF" strokeWidth={stroke.width * 0.55} />
      </>
    );
  }
  if (stroke.kind === 'marker') {
    return <Path {...common} stroke={stroke.color} strokeOpacity={0.6} strokeWidth={stroke.width * 1.8} strokeLinecap="square" />;
  }
  return <Path {...common} stroke={stroke.color} strokeWidth={stroke.width} />;
}

/** All strokes, sized to the overlay. Rendered inside the captured overlay. */
export function DrawingLayer({ strokes, width, height }: { strokes: Stroke[]; width: number; height: number }) {
  if (strokes.length === 0 || width === 0) return null;
  return (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
      {strokes.map((s) => (
        <StrokePath key={s.id} stroke={s} w={width} h={height} />
      ))}
    </Svg>
  );
}

const BRUSHES: { id: BrushKind; icon: keyof typeof MaterialCommunityIcons.glyphMap; label: string }[] = [
  { id: 'pen', icon: 'pen', label: 'Pen' },
  { id: 'marker', icon: 'marker', label: 'Marker' },
  { id: 'neon', icon: 'shimmer', label: 'Neon' },
  { id: 'eraser', icon: 'eraser', label: 'Eraser' },
];

const MIN_W = 2;
const MAX_W = 28;

interface EditorProps {
  strokes: Stroke[];
  /** Overlay rect in screen points */
  frame: { x: number; y: number; width: number; height: number };
  onChange: (strokes: Stroke[]) => void;
  onDone: () => void;
}

/** Draw mode: finger paints on the video area; toolbar on top, colours at the bottom. */
export function DrawEditor({ strokes, frame, onChange, onDone }: EditorProps) {
  const insets = useSafeAreaInsets();
  const [brush, setBrush] = useState<BrushKind>('pen');
  const [color, setColor] = useState('#FFFFFF');
  const [width, setWidth] = useState(8);
  const [live, setLive] = useState<Stroke | null>(null);
  const liveRef = useRef<Stroke | null>(null);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;

  const norm = (x: number, y: number): Pt => ({
    x: Math.min(1, Math.max(0, x / frame.width)),
    y: Math.min(1, Math.max(0, y / frame.height)),
  });

  const eraseAt = (p: Pt) => {
    const rx = 18 / frame.width;
    const ry = 18 / frame.height;
    const kept = strokesRef.current.filter(
      (s) => !s.points.some((q) => Math.abs(q.x - p.x) < rx + (s.width / 2) / frame.width && Math.abs(q.y - p.y) < ry + (s.width / 2) / frame.height)
    );
    if (kept.length !== strokesRef.current.length) {
      optionSelect();
      onChange(kept);
    }
  };

  const pan = Gesture.Pan()
    .runOnJS(true)
    .minDistance(0)
    .maxPointers(1)
    .onBegin((e) => {
      const p = norm(e.x, e.y);
      if (brush === 'eraser') return eraseAt(p);
      const s: Stroke = { id: `s${Date.now()}`, kind: brush, color, width, points: [p] };
      liveRef.current = s;
      setLive(s);
    })
    .onUpdate((e) => {
      const p = norm(e.x, e.y);
      if (brush === 'eraser') return eraseAt(p);
      const s = liveRef.current;
      if (!s) return;
      const last = s.points[s.points.length - 1];
      // Skip sub-pixel moves to keep paths light
      if (Math.abs(last.x - p.x) * frame.width < 1.5 && Math.abs(last.y - p.y) * frame.height < 1.5) return;
      const next = { ...s, points: [...s.points, p] };
      liveRef.current = next;
      setLive(next);
    })
    .onFinalize(() => {
      const s = liveRef.current;
      liveRef.current = null;
      setLive(null);
      if (s) onChange([...strokesRef.current, s]);
    });

  const undo = () => {
    if (strokes.length === 0) return;
    optionSelect();
    onChange(strokes.slice(0, -1));
  };

  return (
    <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(120)} style={styles.root} pointerEvents="box-none">
      {/* Drawing surface, exactly over the video */}
      <GestureDetector gesture={pan}>
        <View style={[styles.surface, { left: frame.x, top: frame.y, width: frame.width, height: frame.height }]}>
          {live && <DrawingLayer strokes={[live]} width={frame.width} height={frame.height} />}
        </View>
      </GestureDetector>

      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
        <Pressable
          onPress={undo}
          disabled={strokes.length === 0}
          style={[styles.iconBtn, strokes.length === 0 && { opacity: 0.35 }]}
          accessibilityRole="button"
          accessibilityLabel="Undo last stroke"
        >
          <Ionicons name="arrow-undo" size={22} color="#FFFFFF" />
        </Pressable>
        <View style={styles.brushes}>
          {BRUSHES.map((b) => {
            const active = b.id === brush;
            return (
              <Pressable
                key={b.id}
                onPress={() => {
                  optionSelect();
                  setBrush(b.id);
                }}
                style={[styles.iconBtn, active && styles.iconBtnOn]}
                accessibilityRole="button"
                accessibilityLabel={b.label}
                accessibilityState={{ selected: active }}
              >
                <MaterialCommunityIcons name={b.icon} size={22} color={active ? '#000000' : '#FFFFFF'} />
              </Pressable>
            );
          })}
        </View>
        <Pressable onPress={onDone} hitSlop={10} accessibilityRole="button">
          <Text style={styles.done}>Done</Text>
        </Pressable>
      </View>

      <View style={[styles.slider, { top: insets.top + 120 }]}>
        <VerticalSlider value={(width - MIN_W) / (MAX_W - MIN_W)} onChange={(v) => setWidth(Math.round(MIN_W + v * (MAX_W - MIN_W)))} />
        <View style={[styles.sizeDot, { width: width, height: width, borderRadius: width / 2, backgroundColor: color }]} />
      </View>

      {brush !== 'eraser' && (
        <View style={[styles.bottom, { bottom: insets.bottom + 12 }]}>
          <ColorRow value={color} onChange={setColor} />
        </View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 50,
  },
  surface: {
    position: 'absolute',
  },
  topBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
  },
  brushes: {
    flexDirection: 'row',
    gap: 6,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  iconBtnOn: {
    backgroundColor: '#FFFFFF',
  },
  done: {
    fontFamily: Fonts.interBold,
    fontSize: 17,
    color: '#FFFFFF',
  },
  slider: {
    position: 'absolute',
    left: 10,
    alignItems: 'center',
    gap: 14,
  },
  sizeDot: {
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.8)',
  },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
});
