/**
 * One way to play a story's music, whatever its source:
 *  - library / imported files → expo-av from the chosen start
 *  - Apple Music, subscriber  → the full song through MusicKit
 *  - Apple Music, no sub      → Apple's 30s preview through expo-av
 */
import { Audio } from 'expo-av';

import { appleMusicPause, appleMusicPlay, appleMusicSeek, appleMusicStatus, appleMusicStop } from './appleMusic';

export interface PlayableMusic {
  provider?: 'library' | 'apple_music';
  /** Library: asset module / file / URL. Apple Music: unused */
  source?: string | number;
  appleMusicId?: string;
  previewUrl?: string;
  startMs: number;
  volume?: number;
}

export interface MusicHandle {
  /** 'full' = whole Apple Music song, 'preview' = 30s clip, 'file' = library audio */
  mode: 'full' | 'preview' | 'file';
  durationMs: number | null;
  /** Jump to the chosen start and play */
  restart: () => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  seek: (ms: number) => Promise<void>;
  setVolume: (v: number) => Promise<void>;
  unload: () => Promise<void>;
}

async function avHandle(src: string | number, startMs: number, volume: number, mode: 'preview' | 'file'): Promise<MusicHandle> {
  await Audio.setAudioModeAsync({ playsInSilentModeIOS: true, allowsRecordingIOS: false }).catch(() => {});
  const { sound, status } = await Audio.Sound.createAsync(typeof src === 'number' ? src : { uri: src }, {
    shouldPlay: false,
    isLooping: true,
    volume,
  });
  const offset = mode === 'preview' ? 0 : startMs;
  return {
    mode,
    durationMs: status.isLoaded ? status.durationMillis ?? null : null,
    restart: async () => {
      await sound.setPositionAsync(offset).catch(() => {});
      await sound.playAsync().catch(() => {});
    },
    pause: async () => void (await sound.pauseAsync().catch(() => {})),
    resume: async () => void (await sound.playAsync().catch(() => {})),
    seek: async (ms) => void (await sound.setPositionAsync(mode === 'preview' ? 0 : ms).catch(() => {})),
    setVolume: async (v) => void (await sound.setVolumeAsync(v).catch(() => {})),
    unload: async () => void (await sound.unloadAsync().catch(() => {})),
  };
}

export async function loadMusic(m: PlayableMusic): Promise<MusicHandle> {
  if (m.provider === 'apple_music' && m.appleMusicId) {
    const status = await appleMusicStatus().catch(() => null);
    if (status?.canPlayCatalog) {
      const id = m.appleMusicId;
      let start = m.startMs;
      return {
        mode: 'full',
        durationMs: null,
        restart: async () => void (await appleMusicPlay(id, start).catch((e) => console.warn('[Music] play failed:', e))),
        pause: async () => void (await appleMusicPause().catch(() => {})),
        resume: async () => void (await appleMusicPlay(id, start).catch(() => {})),
        seek: async (ms) => {
          start = ms;
          await appleMusicSeek(ms).catch(() => {});
        },
        // MusicKit follows the system volume
        setVolume: async () => {},
        unload: async () => void (await appleMusicStop().catch(() => {})),
      };
    }
    if (!m.previewUrl) throw new Error('No preview available for this song');
    return avHandle(m.previewUrl, 0, m.volume ?? 1, 'preview');
  }
  if (m.source === undefined || m.source === '') throw new Error('No music source');
  return avHandle(m.source, m.startMs, m.volume ?? 1, 'file');
}
