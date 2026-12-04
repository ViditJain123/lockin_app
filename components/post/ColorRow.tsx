import React from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { STORY_COLORS } from '@/constants/StoryText';
import { optionSelect } from '@/lib/haptics';

/** Horizontal swatch strip, like Instagram's colour row above the keyboard. */
export default function ColorRow({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      contentContainerStyle={styles.row}
    >
      {STORY_COLORS.map((c) => {
        const active = c.toLowerCase() === value.toLowerCase();
        return (
          <Pressable
            key={c}
            onPress={() => {
              optionSelect();
              onChange(c);
            }}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel={`Colour ${c}`}
            accessibilityState={{ selected: active }}
          >
            <View style={[styles.swatch, active && styles.active, { backgroundColor: c }]} />
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: 14,
    gap: 10,
    alignItems: 'center',
    height: 44,
  },
  swatch: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  active: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 3,
  },
});
