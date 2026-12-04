import { Ionicons } from '@expo/vector-icons';
import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { Fonts } from '@/constants/Fonts';
import { optionSelect } from '@/lib/haptics';

/** Bin that appears at the bottom while dragging a text; drop on it to delete. */
export default function TrashZone({ bottom, over }: { bottom: number; over: boolean }) {
  const size = useSharedValue(1);
  useEffect(() => {
    size.value = withSpring(over ? 1.3 : 1, { damping: 12 });
    if (over) optionSelect();
  }, [over]);
  const ring = useAnimatedStyle(() => ({ transform: [{ scale: size.value }] }));

  return (
    <Animated.View
      entering={FadeIn.duration(120)}
      exiting={FadeOut.duration(120)}
      pointerEvents="none"
      style={[styles.wrap, { bottom }]}
    >
      <Animated.View style={[styles.circle, over && styles.circleOver, ring]}>
        <Ionicons name="trash-outline" size={26} color="#FFFFFF" />
      </Animated.View>
      <View style={styles.labelWrap}>
        <Text style={styles.label}>{over ? 'Release to delete' : 'Drag here to delete'}</Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 40,
  },
  circle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  circleOver: {
    backgroundColor: '#ED4956',
    borderColor: '#ED4956',
  },
  labelWrap: {
    marginTop: 8,
  },
  label: {
    fontFamily: Fonts.interSemiBold,
    fontSize: 12,
    color: '#FFFFFF',
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowRadius: 4,
  },
});
