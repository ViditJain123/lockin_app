/**
 * Apple Music (MusicKit) bridge.
 *
 * Apple Music songs are never burned into videos. A story keeps the song id
 * and start time, and each viewer streams it: the full song for subscribers,
 * the 30-second preview for everyone else.
 */
import { NativeModules } from 'react-native';

const { TimelapseModule } = NativeModules;

export type AppleMusicAuth = 'authorized' | 'denied' | 'restricted' | 'notDetermined' | 'unknown';

export interface AppleMusicStatus {
  authorization: AppleMusicAuth;
  /** Active Apple Music subscription: full songs can play */
  canPlayCatalog: boolean;
}

export interface AppleMusicSong {
  id: string;
  title: string;
  artist: string;
  artworkUrl: string;
  durationMs: number;
  previewUrl: string;
  url: string;
  explicit: boolean;
}

/** What a story stores about its song */
export interface StoryMusic {
  provider: 'apple_music';
  id: string;
  title: string;
  artist: string;
  artworkUrl?: string;
  previewUrl?: string;
  url?: string;
  startMs: number;
  durationMs?: number;
}

export function appleMusicAvailable(): boolean {
  return typeof TimelapseModule?.appleMusicStatus === 'function';
}

export async function appleMusicStatus(): Promise<AppleMusicStatus> {
  if (!appleMusicAvailable()) return { authorization: 'unknown', canPlayCatalog: false };
  return TimelapseModule.appleMusicStatus();
}

export function appleMusicAuthorize(): Promise<AppleMusicAuth> {
  return TimelapseModule.appleMusicAuthorize();
}

export function searchAppleMusic(term: string, limit = 25): Promise<AppleMusicSong[]> {
  return TimelapseModule.appleMusicSearch(term, limit);
}

export function appleMusicTopSongs(limit = 30): Promise<AppleMusicSong[]> {
  return TimelapseModule.appleMusicTopSongs(limit);
}

export function appleMusicPlay(songId: string, startMs: number): Promise<boolean> {
  return TimelapseModule.appleMusicPlay(songId, startMs);
}

export function appleMusicSeek(ms: number): Promise<void> {
  return TimelapseModule.appleMusicSeek(ms);
}

export function appleMusicPause(): Promise<void> {
  return TimelapseModule.appleMusicPause();
}

export function appleMusicStop(): Promise<void> {
  return TimelapseModule.appleMusicStop();
}

/** Link to the song in Apple Music (attribution / "open in Apple Music") */
export function appleMusicLink(m: Pick<StoryMusic, 'id' | 'url'>): string {
  return m.url || `https://music.apple.com/song/${m.id}`;
}
