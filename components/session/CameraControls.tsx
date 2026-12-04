import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { Fonts } from '@/constants/Fonts';
import { optionSelect, sliderTick } from '@/lib/haptics';
import {
  cameraInfo,
  focusCamera,
  resetCameraFocus,
  setCameraExposureBias,
  setCameraZoom,
  supportsCameraControls,
  type CameraInfo,
  type CameraPosition,
} from '@/lib/timelapseModule';

const YELLOW = '#FFD60A';
const BOX = 76;
const SUN_TRACK = 150;
const PRESETS = [0.5, 1, 2, 5];
// The preview shows the 4:3 sensor image aspect-filled into the card
const SENSOR_ASPECT = 3 / 4;

/** Tap point in the card → 0..1 of the (portrait) sensor image */
function toSensor(x: number, y: number, w: number, h: number) {
  let cw = w;
  let ch = h;
  if (w / h > SENSOR_ASPECT) ch = w / SENSOR_ASPECT;
  else cw = h * SENSOR_ASPECT;
  const ox = (cw - w) / 2;
  const oy = (ch - h) / 2;
  return { x: Math.min(1, Math.max(0, (x + ox) / cw)), y: Math.min(1, Math.max(0, (y + oy) / ch)) };
}

const fmtZoom = (z: number) => (z < 1 ? `.${Math.round(z * 10)}` : Number.isInteger(z) ? `${z}` : z.toFixed(1));

interface Props {
  facing: CameraPosition;
  width: number;
  height: number;
  /** Bumped by the parent when the camera (re)starts, so zoom is re-applied */
  readyKey: number;
}

/**
 * iPhone Camera-style controls over the preview: tap to focus + meter,
 * long-press for AE/AF lock, drag the sun to change exposure, lens buttons
 * for 0.5× / 1× / 2× / 5×.
 */
export default function CameraControls({ facing, width, height, readyKey }: Props) {
  const enabled = supportsCameraControls();
  const [info, setInfo] = useState<CameraInfo | null>(null);
  const [zoom, setZoom] = useState(1);
  const [focus, setFocus] = useState<{ x: number; y: number; locked: boolean } | null>(null);
  const [bias, setBias] = useState(0);
  const [dim, setDim] = useState(false);
  const fadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const biasStart = useRef(0);
  const lastTick = useRef(0);
  const boxScale = useSharedValue(1);

  // Camera (re)started or flipped: back to 1×, centre focus, no bias
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setFocus(null);
    setBias(0);
    setZoom(1);
    const apply = async () => {
      try {
        const i = await cameraInfo(facing);
        if (!alive) return;
        setInfo(i);
        await setCameraZoom(facing, 1, false);
        await resetCameraFocus(facing);
      } catch (e) {
        console.warn('[CameraControls] init failed:', e);
      }
    };
    // expo-camera resets zoom when it attaches the device; apply after it
    const t1 = setTimeout(apply, 250);
    const t2 = setTimeout(apply, 900);
    return () => {
      alive = false;
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [facing, readyKey, enabled]);

  useEffect(() => () => {
    if (fadeTimer.current) clearTimeout(fadeTimer.current);
  }, []);

  const scheduleFade = useCallback((locked: boolean) => {
    if (fadeTimer.current) clearTimeout(fadeTimer.current);
    setDim(false);
    fadeTimer.current = setTimeout(() => {
      // Locked focus stays on screen (dimmed), like the Camera app
      if (locked) setDim(true);
      else setFocus(null);
    }, 3000);
  }, []);

  const focusAt = useCallback(
    (x: number, y: number, lock: boolean) => {
      const p = toSensor(x, y, width, height);
      setFocus({ x, y, locked: lock });
      setBias(0);
      boxScale.value = withSequence(withTiming(1.45, { duration: 0 }), withTiming(1, { duration: 260 }));
      if (lock) {
        boxScale.value = withSequence(
          withTiming(1.45, { duration: 0 }),
          withTiming(1, { duration: 260 }),
          withTiming(1.12, { duration: 140 }),
          withTiming(1, { duration: 140 })
        );
      }
      optionSelect();
      focusCamera(facing, p.x, p.y, lock).catch(() => {});
      scheduleFade(lock);
    },
    [width, height, facing, scheduleFade]
  );

  const applyBias = useCallback(
    (v: number) => {
      const min = info?.minBias ?? -2;
      const max = info?.maxBias ?? 2;
      // The Camera app's slider covers about ±2 EV
      const clamped = Math.min(Math.min(max, 2), Math.max(Math.max(min, -2), v));
      setBias(clamped);
      if (Math.abs(clamped - lastTick.current) >= 0.5 || (clamped === 0 && lastTick.current !== 0)) {
        lastTick.current = Math.round(clamped * 2) / 2;
        sliderTick();
      }
      setCameraExposureBias(facing, clamped).catch(() => {});
    },
    [info, facing]
  );

  const tap = Gesture.Tap()
    .runOnJS(true)
    .maxDuration(350)
    .onEnd((e, ok) => {
      if (ok) focusAt(e.x, e.y, false);
    });

  const longPress = Gesture.LongPress()
    .runOnJS(true)
    .minDuration(600)
    .onStart((e) => focusAt(e.x, e.y, true));

  // Once a focus box is up, dragging up/down anywhere moves the sun
  const pan = Gesture.Pan()
    .runOnJS(true)
    .enabled(!!focus)
    .activeOffsetY([-8, 8])
    .failOffsetX([-30, 30])
    .onBegin(() => {
      biasStart.current = bias;
      if (fadeTimer.current) clearTimeout(fadeTimer.current);
      setDim(false);
    })
    .onUpdate((e) => applyBias(biasStart.current - (e.translationY / SUN_TRACK) * 2))
    .onFinalize(() => scheduleFade(focus?.locked ?? false));

  const gesture = Gesture.Race(pan, Gesture.Exclusive(longPress, tap));

  const boxStyle = useAnimatedStyle(() => ({ transform: [{ scale: boxScale.value }] }));

  if (!enabled || width === 0) return null;

  const presets = PRESETS.filter((p) => !info || (p >= info.minMultiplier - 0.01 && p <= info.maxMultiplier + 0.01));
  const activePreset = presets.reduce((best, p) => (Math.abs(p - zoom) < Math.abs(best - zoom) ? p : best), presets[0] ?? 1);

  const chooseZoom = (z: number) => {
    optionSelect();
    setZoom(z);
    setCameraZoom(facing, z, true)
      .then((applied) => setZoom(applied))
      .catch(() => {});
  };

  // Sun position: +2 EV at the top of the track, −2 at the bottom
  const sunOffset = (-bias / 2) * (SUN_TRACK / 2);
  const sideX = focus && focus.x + BOX / 2 + 34 > width ? -BOX / 2 - 22 : BOX / 2 + 14;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <GestureDetector gesture={gesture}>
        <View style={StyleSheet.absoluteFill} collapsable={false} />
      </GestureDetector>

      {focus && (
        <View pointerEvents="none" style={[styles.focusWrap, { left: focus.x, top: focus.y, opacity: dim ? 0.45 : 1 }]}>
          <Animated.View style={[styles.box, boxStyle]} />
          <View style={[styles.sunTrack, { left: sideX + 9, height: SUN_TRACK, top: -SUN_TRACK / 2 }]}>
            <View style={[styles.trackLine, { height: SUN_TRACK / 2 + sunOffset - 13, top: 0 }]} />
            <View style={[styles.trackLine, { height: SUN_TRACK / 2 - sunOffset - 13, bottom: 0 }]} />
          </View>
          <View style={[styles.sun, { left: sideX, top: sunOffset - 10 }]}>
            <Ionicons name="sunny" size={20} color={YELLOW} />
          </View>
        </View>
      )}

      {focus?.locked && (
        <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(150)} pointerEvents="none" style={styles.lockBanner}>
          <Text style={styles.lockText}>AE/AF LOCK</Text>
        </Animated.View>
      )}

      {bias !== 0 && focus && (
        <View pointerEvents="none" style={styles.biasBadge}>
          <Ionicons name="sunny" size={12} color={YELLOW} />
          <Text style={styles.biasText}>{bias > 0 ? '+' : ''}{bias.toFixed(1)}</Text>
        </View>
      )}

      {presets.length > 1 && (
        <View style={styles.zoomRow} pointerEvents="box-none">
          <View style={styles.zoomPill}>
            {presets.map((p) => {
              const on = p === activePreset;
              return (
                <Pressable
                  key={p}
                  onPress={() => chooseZoom(p)}
                  hitSlop={6}
                  style={[styles.zoomBtn, on && styles.zoomBtnOn]}
                  accessibilityRole="button"
                  accessibilityLabel={`${p} times zoom`}
                  accessibilityState={{ selected: on }}
                >
                  <Text style={[styles.zoomText, on && styles.zoomTextOn]}>
                    {on ? `${fmtZoom(Math.round(zoom * 10) / 10)}×` : fmtZoom(p)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  focusWrap: {
    position: 'absolute',
    width: 0,
    height: 0,
  },
  box: {
    position: 'absolute',
    left: -BOX / 2,
    top: -BOX / 2,
    width: BOX,
    height: BOX,
    borderWidth: 1.5,
    borderColor: YELLOW,
  },
  sunTrack: {
    position: 'absolute',
    width: 1,
  },
  trackLine: {
    position: 'absolute',
    left: 0,
    width: 1,
    backgroundColor: YELLOW,
  },
  sun: {
    position: 'absolute',
    width: 20,
    height: 20,
  },
  lockBanner: {
    position: 'absolute',
    top: 64,
    alignSelf: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    backgroundColor: YELLOW,
  },
  lockText: {
    fontFamily: Fonts.interBold,
    fontSize: 12,
    letterSpacing: 0.5,
    color: '#000',
  },
  biasBadge: {
    position: 'absolute',
    top: 64,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  biasText: {
    fontFamily: Fonts.monoSemiBold,
    fontSize: 12,
    color: YELLOW,
  },
  zoomRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 58,
    alignItems: 'center',
  },
  zoomPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 4,
    borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.32)',
  },
  zoomBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  zoomBtnOn: {
    width: 38,
    height: 38,
    borderRadius: 19,
  },
  zoomText: {
    fontFamily: Fonts.interBold,
    fontSize: 11,
    color: '#FFF',
  },
  zoomTextOn: {
    fontSize: 13,
    color: YELLOW,
  },
});
