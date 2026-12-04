import React, { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import type { TextItem } from '@/store/usePostSessionStore';

import StoryTextView from './StoryTextView';

interface Props {
  item: TextItem;
  /** Overlay size in points */
  width: number;
  height: number;
  /** Screen Y past which a drop deletes the text */
  trashTop: number;
  editable: boolean;
  onChange: (item: TextItem) => void;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  onDrag: (state: { active: boolean; overTrash: boolean }) => void;
}

/** A text on the video you can drag, pinch, rotate, tap to edit, or drop on the bin. */
export default function TextSticker({ item, width, height, trashTop, editable, onChange, onEdit, onDelete, onDrag }: Props) {
  const x = useSharedValue(item.x * width);
  const y = useSharedValue(item.y * height);
  const scale = useSharedValue(item.scale);
  const rotation = useSharedValue(item.rotation);
  const halfW = useSharedValue(0);
  const halfH = useSharedValue(0);
  const over = useSharedValue(false);
  const shrink = useSharedValue(1);
  const start = useSharedValue({ x: 0, y: 0, s: 1, r: 0 });

  // Follow outside changes (e.g. the overlay resized after a rotate)
  useEffect(() => {
    x.value = item.x * width;
    y.value = item.y * height;
    scale.value = item.scale;
    rotation.value = item.rotation;
  }, [item.x, item.y, item.scale, item.rotation, width, height]);

  const commit = (nx: number, ny: number, s: number, r: number) =>
    onChange({
      ...item,
      x: Math.min(1, Math.max(0, nx / width)),
      y: Math.min(1, Math.max(0, ny / height)),
      scale: s,
      rotation: r,
    });

  const pan = Gesture.Pan()
    .enabled(editable)
    .averageTouches(true)
    .onStart(() => {
      start.value = { x: x.value, y: y.value, s: scale.value, r: rotation.value };
      runOnJS(onDrag)({ active: true, overTrash: false });
    })
    .onUpdate((e) => {
      x.value = start.value.x + e.translationX;
      y.value = start.value.y + e.translationY;
      const isOver = e.absoluteY > trashTop;
      if (isOver !== over.value) {
        over.value = isOver;
        shrink.value = withSpring(isOver ? 0.45 : 1, { damping: 16 });
        runOnJS(onDrag)({ active: true, overTrash: isOver });
      }
    })
    .onEnd(() => {
      if (over.value) {
        runOnJS(onDelete)(item.id);
      } else {
        runOnJS(commit)(x.value, y.value, scale.value, rotation.value);
      }
    })
    .onFinalize(() => {
      over.value = false;
      shrink.value = 1;
      runOnJS(onDrag)({ active: false, overTrash: false });
    });

  const pinch = Gesture.Pinch()
    .enabled(editable)
    .onStart(() => {
      start.value = { ...start.value, s: scale.value };
    })
    .onUpdate((e) => {
      scale.value = Math.min(6, Math.max(0.3, start.value.s * e.scale));
    })
    .onEnd(() => runOnJS(commit)(x.value, y.value, scale.value, rotation.value));

  const rotate = Gesture.Rotation()
    .enabled(editable)
    .onStart(() => {
      start.value = { ...start.value, r: rotation.value };
    })
    .onUpdate((e) => {
      rotation.value = start.value.r + e.rotation;
    })
    .onEnd(() => runOnJS(commit)(x.value, y.value, scale.value, rotation.value));

  const tap = Gesture.Tap()
    .enabled(editable)
    .onEnd(() => runOnJS(onEdit)(item.id));

  const gesture = Gesture.Race(tap, Gesture.Simultaneous(pan, pinch, rotate));

  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: x.value - halfW.value },
      { translateY: y.value - halfH.value },
      { rotate: `${rotation.value}rad` },
      { scale: scale.value * shrink.value },
    ],
    opacity: over.value ? 0.7 : 1,
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        style={[styles.sticker, { maxWidth: width * 0.92 }, style]}
        onLayout={(e) => {
          halfW.value = e.nativeEvent.layout.width / 2;
          halfH.value = e.nativeEvent.layout.height / 2;
        }}
        hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
      >
        <StoryTextView item={item} />
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  sticker: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
});
