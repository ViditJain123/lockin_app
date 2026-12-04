import { create } from 'zustand';

/**
 * The finished-but-not-yet-posted session that moves through
 * edit → save → share. In memory only: the timelapse and the session itself
 * are already saved to disk/gallery before this flow starts, so losing the
 * draft (app killed mid-edit) only loses the edits.
 */

export type TextFont = 'classic' | 'modern' | 'neon' | 'typewriter' | 'strong' | 'bubble';
export type TextBackground = 'none' | 'solid' | 'soft';
export type TextAlign = 'center' | 'left' | 'right';

export interface TextItem {
  id: string;
  text: string;
  /** Centre of the text, as a fraction of the overlay (0..1) */
  x: number;
  y: number;
  scale: number;
  /** Radians */
  rotation: number;
  color: string;
  background: TextBackground;
  font: TextFont;
  align: TextAlign;
  /** Base size in points, before `scale` */
  fontSize: number;
}

export type BrushKind = 'pen' | 'marker' | 'neon' | 'eraser';

export interface Stroke {
  id: string;
  kind: Exclude<BrushKind, 'eraser'>;
  color: string;
  /** Points */
  width: number;
  /** Fractions of the overlay (0..1) */
  points: { x: number; y: number }[];
}

export interface MusicChoice {
  /** 'library' (default) is burned into the video; 'apple_music' plays alongside the story */
  provider?: 'library' | 'apple_music';
  trackId: string;
  title: string;
  artist: string;
  /** Library: local file URI, bundled asset module id, or remote URL. Apple Music: preview URL */
  source: string | number;
  startMs: number;
  volume: number;
  appleMusic?: {
    id: string;
    artworkUrl: string;
    previewUrl: string;
    url: string;
    durationMs: number;
  };
}

export const isAppleMusic = (m: MusicChoice | null | undefined): m is MusicChoice & { appleMusic: NonNullable<MusicChoice['appleMusic']> } =>
  !!m && m.provider === 'apple_music' && !!m.appleMusic;

export interface Edits {
  texts: TextItem[];
  strokes: Stroke[];
  trimStartMs: number;
  /** null = to the end */
  trimEndMs: number | null;
  /** Clockwise, 0 / 90 / 180 / 270 */
  rotation: number;
  music: MusicChoice | null;
}

export const EMPTY_EDITS: Edits = {
  texts: [],
  strokes: [],
  trimStartMs: 0,
  trimEndMs: null,
  rotation: 0,
  music: null,
};

export function hasEdits(e: Edits): boolean {
  return (
    e.texts.length > 0 ||
    e.strokes.length > 0 ||
    e.trimStartMs > 0 ||
    e.trimEndMs !== null ||
    e.rotation % 360 !== 0 ||
    e.music !== null
  );
}

/** Edits that change the video file (Apple Music plays alongside instead) */
export function needsExport(e: Edits): boolean {
  return (
    e.texts.length > 0 ||
    e.strokes.length > 0 ||
    e.trimStartMs > 0 ||
    e.trimEndMs !== null ||
    e.rotation % 360 !== 0 ||
    (e.music !== null && !isAppleMusic(e.music))
  );
}

export interface PostSessionDraft {
  /** Gallery recording id (also the local session id) */
  recordingId: string;
  /** Original timelapse as recorded */
  originalUri: string;
  lockedInSeconds: number;
  /** Video with the edits burned in; null until exported */
  renderedUri: string | null;
  tag: string | null;
  note: string;
}

interface PostSessionState {
  draft: PostSessionDraft | null;
  edits: Edits;
  start: (d: Pick<PostSessionDraft, 'recordingId' | 'originalUri' | 'lockedInSeconds'>) => void;
  setEdits: (fn: (e: Edits) => Edits) => void;
  revertEdits: () => void;
  patchDraft: (changes: Partial<PostSessionDraft>) => void;
  clear: () => void;
}

export const usePostSessionStore = create<PostSessionState>((set) => ({
  draft: null,
  edits: EMPTY_EDITS,
  start: (d) => set({ draft: { ...d, renderedUri: null, tag: null, note: '' }, edits: EMPTY_EDITS }),
  setEdits: (fn) => set((s) => ({ edits: fn(s.edits) })),
  revertEdits: () => set({ edits: EMPTY_EDITS }),
  patchDraft: (changes) => set((s) => (s.draft ? { draft: { ...s.draft, ...changes } } : s)),
  clear: () => set({ draft: null, edits: EMPTY_EDITS }),
}));
