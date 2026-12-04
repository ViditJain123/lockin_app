import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Fonts } from '@/constants/Fonts';
import { fontFace, nextBackground, TEXT_FONTS, textColors, textStyle } from '@/constants/StoryText';
import { optionSelect } from '@/lib/haptics';
import type { TextAlign, TextItem } from '@/store/usePostSessionStore';

import { boxPadding } from './StoryTextView';
import ColorRow from './ColorRow';
import VerticalSlider from './VerticalSlider';

const MIN_SIZE = 18;
const MAX_SIZE = 72;
const NEXT_ALIGN: Record<TextAlign, TextAlign> = { center: 'left', left: 'right', right: 'center' };
const ALIGN_ICON: Record<TextAlign, keyof typeof MaterialCommunityIcons.glyphMap> = {
  center: 'format-align-center',
  left: 'format-align-left',
  right: 'format-align-right',
};

interface Props {
  item: TextItem;
  onDone: (item: TextItem) => void;
}

/** Full-screen text composer: type, pick font, colour, background, alignment and size. */
export default function TextEditorOverlay({ item: initial, onDone }: Props) {
  const insets = useSafeAreaInsets();
  const [item, setItem] = useState<TextItem>(initial);
  const [showColors, setShowColors] = useState(false);
  const [keyboard, setKeyboard] = useState(0);
  const inputRef = useRef<TextInput>(null);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardWillShow', (e) => setKeyboard(e.endCoordinates.height));
    const showAndroid = Keyboard.addListener('keyboardDidShow', (e) => setKeyboard(e.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboard(0));
    return () => {
      show.remove();
      showAndroid.remove();
      hide.remove();
    };
  }, []);

  const patch = (changes: Partial<TextItem>) => setItem((x) => ({ ...x, ...changes }));
  const finish = () => {
    Keyboard.dismiss();
    onDone(item);
  };

  const style = textStyle(item);
  const { box } = textColors(item);
  const pad = boxPadding(item);
  const sizeValue = (item.fontSize - MIN_SIZE) / (MAX_SIZE - MIN_SIZE);

  return (
    <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(120)} style={styles.root}>
      {/* Tap outside the text to finish, like Instagram */}
      <Pressable style={StyleSheet.absoluteFill} onPress={finish} accessibilityLabel="Finish editing text" />

      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <View style={styles.topTools}>
          <Pressable
            onPress={() => {
              optionSelect();
              setShowColors((v) => !v);
            }}
            style={[styles.toolBtn, showColors && styles.toolBtnOn]}
            accessibilityRole="button"
            accessibilityLabel="Text colour"
          >
            <View style={[styles.colorDot, { backgroundColor: item.color }]} />
          </Pressable>
          <Pressable
            onPress={() => {
              optionSelect();
              patch({ background: nextBackground(item.background) });
            }}
            style={[styles.toolBtn, item.background !== 'none' && styles.toolBtnOn]}
            accessibilityRole="button"
            accessibilityLabel="Text background"
          >
            <View
              style={[
                styles.aBox,
                item.background === 'solid' && { backgroundColor: '#FFFFFF' },
                item.background === 'soft' && { backgroundColor: 'rgba(255,255,255,0.45)' },
              ]}
            >
              <Text style={[styles.aText, item.background === 'solid' && { color: '#000' }]}>A</Text>
            </View>
          </Pressable>
          <Pressable
            onPress={() => {
              optionSelect();
              patch({ align: NEXT_ALIGN[item.align] });
            }}
            style={styles.toolBtn}
            accessibilityRole="button"
            accessibilityLabel={`Align ${item.align}`}
          >
            <MaterialCommunityIcons name={ALIGN_ICON[item.align]} size={22} color="#FFFFFF" />
          </Pressable>
        </View>
        <Pressable onPress={finish} hitSlop={10} accessibilityRole="button">
          <Text style={styles.done}>Done</Text>
        </Pressable>
      </View>

      <View style={[styles.slider, { top: insets.top + 120 }]}>
        <VerticalSlider value={sizeValue} onChange={(v) => patch({ fontSize: Math.round(MIN_SIZE + v * (MAX_SIZE - MIN_SIZE)) })} />
      </View>

      <View
        style={[styles.inputArea, { top: insets.top + 64, bottom: keyboard + 64 }]}
        pointerEvents="box-none"
      >
        <View
          style={{
            backgroundColor: box ?? 'transparent',
            borderRadius: item.fontSize * 0.32,
            paddingHorizontal: pad.h,
            paddingVertical: pad.v,
            maxWidth: '84%',
          }}
        >
          <TextInput
            ref={inputRef}
            value={item.text}
            onChangeText={(text) => patch({ text })}
            autoFocus
            multiline
            scrollEnabled={false}
            keyboardAppearance="dark"
            selectionColor={item.background === 'solid' ? '#000000' : item.color}
            placeholder="Type something…"
            placeholderTextColor="rgba(255,255,255,0.5)"
            style={[style, styles.input]}
          />
        </View>
      </View>

      <View style={[styles.bottom, { bottom: keyboard + 8 }]}>
        {showColors ? (
          <ColorRow value={item.color} onChange={(color) => patch({ color })} />
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            contentContainerStyle={styles.fontRow}
          >
            {TEXT_FONTS.map((f) => {
              const active = f.id === item.font;
              return (
                <Pressable
                  key={f.id}
                  onPress={() => {
                    optionSelect();
                    patch({ font: f.id });
                  }}
                  style={[styles.fontChip, active && styles.fontChipOn]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                >
                  <Text style={[styles.fontChipText, fontFace(f.id), { fontStyle: 'normal' }, active && { color: '#000' }]}>
                    {f.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.55)',
    zIndex: 50,
  },
  topBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  topTools: {
    flexDirection: 'row',
    gap: 10,
  },
  toolBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolBtnOn: {
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  colorDot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
  },
  aBox: {
    width: 26,
    height: 26,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  aText: {
    fontFamily: Fonts.interBold,
    fontSize: 15,
    color: '#FFFFFF',
  },
  done: {
    fontFamily: Fonts.interBold,
    fontSize: 17,
    color: '#FFFFFF',
  },
  slider: {
    position: 'absolute',
    left: 10,
    zIndex: 2,
  },
  inputArea: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    minWidth: 24,
    padding: 0,
    margin: 0,
  },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  fontRow: {
    paddingHorizontal: 14,
    gap: 8,
    alignItems: 'center',
    height: 44,
  },
  fontChip: {
    paddingHorizontal: 14,
    height: 34,
    borderRadius: 17,
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  fontChipOn: {
    backgroundColor: '#FFFFFF',
    borderColor: '#FFFFFF',
  },
  fontChipText: {
    fontSize: 15,
    color: '#FFFFFF',
    textTransform: 'none',
  },
});
