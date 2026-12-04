/**
 * Turns the editor's state into a finished video.
 *
 * Text and drawings are captured from the on-screen overlay as one
 * transparent PNG (react-native-view-shot), then the native exporter burns
 * it in together with the trim, rotation and music.
 */
import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system/legacy';
import type { RefObject } from 'react';
import type { View } from 'react-native';
import { captureRef } from 'react-native-view-shot';

import type { Edits } from '@/store/usePostSessionStore';
import { isAppleMusic, needsExport } from '@/store/usePostSessionStore';

import { exportEditedVideo, supportsEditExport } from './timelapseModule';

/** Local file URI for a music source (bundled asset, remote URL or file). */
export async function resolveAudioFile(source: string | number): Promise<string> {
  if (typeof source === 'number') {
    const asset = Asset.fromModule(source);
    await asset.downloadAsync();
    if (!asset.localUri) throw new Error('Music file unavailable');
    return asset.localUri;
  }
  if (/^https?:/i.test(source)) {
    const dir = `${FileSystem.cacheDirectory}music/`;
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
    const name = source.split('?')[0].split('/').pop() || 'track.m4a';
    const target = `${dir}${encodeURIComponent(name)}`;
    const info = await FileSystem.getInfoAsync(target);
    if (info.exists && info.size) return target;
    const res = await FileSystem.downloadAsync(source, target);
    if (res.status !== 200) throw new Error(`Music download failed (${res.status})`);
    return target;
  }
  return source;
}

/** Output frame size for a video of `natural` size after `rotation`. */
export function rotatedSize(natural: { width: number; height: number }, rotation: number) {
  const sideways = Math.abs(rotation % 180) === 90;
  return sideways ? { width: natural.height, height: natural.width } : natural;
}

export interface RenderInput {
  originalUri: string;
  durationMs: number;
  edits: Edits;
  overlayRef: RefObject<View | null>;
  /** Pixel size of the source video (before rotation) */
  naturalSize: { width: number; height: number };
}

/**
 * Resolves with the URI of the edited video, or the original when there is
 * nothing to burn in (or this build has no exporter).
 */
export async function renderEdits({ originalUri, durationMs, edits, overlayRef, naturalSize }: RenderInput): Promise<string> {
  if (!needsExport(edits) || !supportsEditExport()) return originalUri;

  let overlayPath: string | undefined;
  if ((edits.texts.length > 0 || edits.strokes.length > 0) && overlayRef.current) {
    const out = rotatedSize(naturalSize, edits.rotation);
    overlayPath = await captureRef(overlayRef, {
      format: 'png',
      quality: 1,
      result: 'tmpfile',
      width: out.width,
      height: out.height,
    });
  }

  // Apple Music is never written into the file; the story plays it alongside
  const burnMusic = edits.music && !isAppleMusic(edits.music) ? edits.music : null;
  let audioPath: string | undefined;
  if (burnMusic) audioPath = await resolveAudioFile(burnMusic.source);

  try {
    return await exportEditedVideo({
      inputPath: originalUri,
      trimStartMs: edits.trimStartMs,
      trimEndMs: edits.trimEndMs ?? durationMs,
      rotation: edits.rotation,
      overlayPath,
      audioPath,
      audioStartMs: burnMusic?.startMs ?? 0,
      audioVolume: burnMusic?.volume ?? 1,
    });
  } finally {
    if (overlayPath) FileSystem.deleteAsync(overlayPath, { idempotent: true }).catch(() => {});
  }
}
