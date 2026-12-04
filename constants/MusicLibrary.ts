/**
 * Tracks offered in the editor's music picker.
 *
 * `source` is either a bundled asset (`require('../assets/music/x.m4a')`) or a
 * remote https URL (downloaded to the cache before export). Only add tracks
 * you have the rights to redistribute inside the app and in shared videos.
 *
 * Users can also import their own audio files from the picker; those live in
 * useMusicStore.
 */

export interface MusicTrack {
  id: string;
  title: string;
  artist: string;
  mood: string;
  source: number | string;
  /** Used for the segment picker before the file has loaded */
  durationMs: number;
}

export const MUSIC_TRACKS: MusicTrack[] = [
  {
    id: 'lc-lofi-desk',
    title: 'Desk Lamp',
    artist: 'Lockin Club',
    mood: 'Lo-fi',
    source: require('../assets/music/desk_lamp.m4a'),
    durationMs: 30_000,
  },
  {
    id: 'lc-deep-pulse',
    title: 'Deep Work Pulse',
    artist: 'Lockin Club',
    mood: 'Focus',
    source: require('../assets/music/deep_work_pulse.m4a'),
    durationMs: 31_200,
  },
  {
    id: 'lc-morning-keys',
    title: 'Morning Keys',
    artist: 'Lockin Club',
    mood: 'Calm',
    source: require('../assets/music/morning_keys.m4a'),
    durationMs: 30_860,
  },
  {
    id: 'lc-brown-noise',
    title: 'Brown Noise',
    artist: 'Lockin Club',
    mood: 'Ambient',
    source: require('../assets/sounds/noise_brown.m4a'),
    durationMs: 30_000,
  },
  {
    id: 'lc-pink-noise',
    title: 'Steady Rain',
    artist: 'Lockin Club',
    mood: 'Ambient',
    source: require('../assets/sounds/noise_pink.m4a'),
    durationMs: 30_000,
  },
];
