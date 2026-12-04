import React from 'react';
import { StyleSheet, Text, View, type ViewStyle } from 'react-native';

import { bubbleOutline, textColors, textStyle } from '@/constants/StoryText';
import type { TextItem } from '@/store/usePostSessionStore';

type Styleable = Pick<TextItem, 'text' | 'color' | 'background' | 'font' | 'fontSize' | 'align'>;

const OUTLINE = [
  [-1, -1], [0, -1], [1, -1],
  [-1, 0], [1, 0],
  [-1, 1], [0, 1], [1, 1],
];

export function boxPadding(item: Pick<TextItem, 'fontSize' | 'background'>) {
  const boxed = item.background !== 'none';
  return {
    h: boxed ? item.fontSize * 0.45 : 4,
    v: boxed ? item.fontSize * 0.2 : 2,
  };
}

/** A story text exactly as it appears on the video (no transform). */
export default function StoryTextView({ item, style }: { item: Styleable; style?: ViewStyle }) {
  const text = textStyle(item);
  const { box } = textColors(item);
  const outline = bubbleOutline(item);
  const pad = boxPadding(item);
  const stroke = Math.max(2, item.fontSize * 0.09);

  return (
    <View
      style={[
        {
          paddingHorizontal: pad.h,
          paddingVertical: pad.v,
          borderRadius: item.fontSize * 0.32,
          backgroundColor: box ?? 'transparent',
        },
        style,
      ]}
    >
      {outline &&
        OUTLINE.map(([dx, dy]) => (
          <Text
            key={`${dx}${dy}`}
            style={[
              text,
              styles.copy,
              {
                left: pad.h + dx * stroke,
                right: pad.h - dx * stroke,
                top: pad.v + dy * stroke,
                color: outline,
              },
            ]}
          >
            {item.text}
          </Text>
        ))}
      <Text style={text}>{item.text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  copy: {
    position: 'absolute',
    textShadowRadius: 0,
    textShadowColor: 'transparent',
  },
});
