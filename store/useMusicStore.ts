import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { MusicTrack } from '@/constants/MusicLibrary';

/** Audio files the user imported from Files, copied into Documents/music/. */

const MUSIC_DIR = 'music/';

interface ImportedTrack {
  id: string;
  title: string;
  /** Path relative to the documents folder (its absolute path changes between installs) */
  file: string;
  durationMs: number;
}

interface MusicState {
  imported: ImportedTrack[];
  importFile: (uri: string, name: string) => Promise<MusicTrack>;
  removeImported: (id: string) => void;
}

export function importedAsTrack(t: ImportedTrack): MusicTrack {
  return {
    id: t.id,
    title: t.title,
    artist: 'Your files',
    mood: 'Imported',
    source: `${FileSystem.documentDirectory}${t.file}`,
    durationMs: t.durationMs,
  };
}

export const useMusicStore = create<MusicState>()(
  persist(
    (set, get) => ({
      imported: [],
      importFile: async (uri, name) => {
        const dir = `${FileSystem.documentDirectory}${MUSIC_DIR}`;
        await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
        const ext = (name.split('.').pop() || 'm4a').toLowerCase().replace(/[^a-z0-9]/g, '') || 'm4a';
        const id = `imp-${Date.now()}`;
        const file = `${MUSIC_DIR}${id}.${ext}`;
        await FileSystem.copyAsync({ from: uri, to: `${FileSystem.documentDirectory}${file}` });
        const track: ImportedTrack = {
          id,
          title: name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Imported track',
          file,
          durationMs: 0,
        };
        set({ imported: [track, ...get().imported].slice(0, 30) });
        return importedAsTrack(track);
      },
      removeImported: (id) => {
        const t = get().imported.find((x) => x.id === id);
        if (t) FileSystem.deleteAsync(`${FileSystem.documentDirectory}${t.file}`, { idempotent: true }).catch(() => {});
        set({ imported: get().imported.filter((x) => x.id !== id) });
      },
    }),
    {
      name: 'lockin-imported-music',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);
