import type { TextStyle } from 'react-native';

import type { TextBackground, TextFont, TextItem } from '@/store/usePostSessionStore';

import { Fonts } from './Fonts';

/** Swatches shown under the text and drawing tools (Instagram's order, plus brand colours). */
export const STORY_COLORS = [
  '#FFFFFF',
  '#000000',
  '#3897F0',
  '#70C050',
  '#FDCB5C',
  '#FD8D32',
  '#FF6600',
  '#ED4956',
  '#D10869',
  '#A307BA',
  '#FFC93C',
  '#262626',
  '#8E8E8E',
  '#DBDBDB',
  '#FFB6C1',
  '#00C2A8',
];

export const FREDOKA_BOLD = 'Fredoka_700Bold';

export const TEXT_FONTS: { id: TextFont; label: string }[] = [
  { id: 'classic', label: 'Classic' },
  { id: 'modern', label: 'Modern' },
  { id: 'neon', label: 'Neon' },
  { id: 'typewriter', label: 'Typewriter' },
  { id: 'strong', label: 'Strong' },
  { id: 'bubble', label: 'Bubble' },
];

const FONT_FACE: Record<TextFont, TextStyle> = {
  classic: { fontFamily: Fonts.interBold },
  modern: { fontFamily: Fonts.display, letterSpacing: 1.5 },
  neon: { fontFamily: Fonts.bold },
  typewriter: { fontFamily: Fonts.monoMedium },
  strong: { fontFamily: Fonts.interExtraBold, textTransform: 'uppercase', fontStyle: 'italic' },
  bubble: { fontFamily: FREDOKA_BOLD },
};

/** Preview face for the font picker chips */
export function fontFace(font: TextFont): TextStyle {
  return FONT_FACE[font];
}

const NEXT_BG: Record<TextBackground, TextBackground> = { none: 'solid', solid: 'soft', soft: 'none' };
export const nextBackground = (b: TextBackground) => NEXT_BG[b];

function isLight(hex: string): boolean {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 170;
}

export function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const a = Math.round(alpha * 255).toString(16).padStart(2, '0');
  return `#${h}${a}`;
}

/** Text colour + optional box behind it, Instagram's "A" button cycle. */
export function textColors(item: Pick<TextItem, 'color' | 'background' | 'font'>): { color: string; box: string | null } {
  if (item.background === 'solid') return { color: isLight(item.color) ? '#000000' : '#FFFFFF', box: item.color };
  if (item.background === 'soft') return { color: '#FFFFFF', box: withAlpha(item.color === '#FFFFFF' ? '#000000' : item.color, 0.55) };
  return { color: item.color, box: null };
}

/** Full text style for an item at its base size (scale is applied as a transform). */
export function textStyle(item: Pick<TextItem, 'color' | 'background' | 'font' | 'fontSize' | 'align'>): TextStyle {
  const { color } = textColors(item);
  const size = item.font === 'modern' ? item.fontSize * 1.25 : item.fontSize;
  const style: TextStyle = {
    ...FONT_FACE[item.font],
    fontSize: size,
    lineHeight: size * 1.22,
    color,
    textAlign: item.align,
  };
  if (item.font === 'neon' && item.background === 'none') {
    style.color = '#FFFFFF';
    style.textShadowColor = item.color;
    style.textShadowRadius = 14;
    style.textShadowOffset = { width: 0, height: 0 };
  } else if (item.background === 'none' && item.font !== 'bubble') {
    // Keeps plain text readable on busy footage
    style.textShadowColor = 'rgba(0,0,0,0.35)';
    style.textShadowRadius = 4;
    style.textShadowOffset = { width: 0, height: 1 };
  }
  return style;
}

/** Bubble text draws a thick contrasting outline (stacked copies behind the text) */
export function bubbleOutline(item: Pick<TextItem, 'color' | 'background' | 'font'>): string | null {
  if (item.font !== 'bubble' || item.background !== 'none') return null;
  return isLight(item.color) ? '#000000' : '#FFFFFF';
}
