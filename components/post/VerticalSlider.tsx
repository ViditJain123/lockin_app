import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Svg, { Path } from 'react-native-svg';

const HEIGHT = 220;
const WIDTH = 34;

/**
 * Instagram's tapered size slider on the left edge. `value` is 0..1,
 * bottom to top.
 */
export default function VerticalSlider({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const set = (y: number) => onChange(Math.min(1, Math.max(0, 1 - y / HEIGHT)));
  const pan = Gesture.Pan()
    .runOnJS(true)
    .minDistance(0)
    .onBegin((e) => set(e.y))
    .onUpdate((e) => set(e.y));

  const thumbTop = (1 - value) * HEIGHT;

  return (
    <GestureDetector gesture={pan}>
      <View style={styles.wrap} hitSlop={{ left: 12, right: 12, top: 12, bottom: 12 }}>
        <Svg width={WIDTH} height={HEIGHT} style={StyleSheet.absoluteFill}>
          <Path
            d={`M ${WIDTH / 2 - 9} 0 L ${WIDTH / 2 + 9} 0 L ${WIDTH / 2 + 2} ${HEIGHT} L ${WIDTH / 2 - 2} ${HEIGHT} Z`}
            fill="rgba(255,255,255,0.35)"
            stroke="rgba(255,255,255,0.7)"
            strokeWidth={1}
          />
        </Svg>
        <View style={[styles.thumb, { top: thumbTop - 13 }]} />
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: WIDTH,
    height: HEIGHT,
    alignItems: 'center',
  },
  thumb: {
    position: 'absolute',
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
});
