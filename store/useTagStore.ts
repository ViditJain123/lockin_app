import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/** Activity tags a user picks from when saving a session. */

export const DEFAULT_TAGS = ['Study', 'Coding', 'Work', 'Reading', 'Writing', 'Design', 'Fitness'];
export const MAX_TAG_LENGTH = 24;

export function cleanTag(raw: string): string {
  return raw.replace(/^#+/, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_LENGTH);
}

interface TagState {
  tags: string[];
  /** Most recently used first */
  recent: string[];
  addTag: (raw: string) => string | null;
  removeTag: (tag: string) => void;
  markUsed: (tag: string) => void;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export const useTagStore = create<TagState>()(
  persist(
    (set, get) => ({
      tags: DEFAULT_TAGS,
      recent: [],
      addTag: (raw) => {
        const tag = cleanTag(raw);
        if (!tag) return null;
        const existing = get().tags.find((t) => same(t, tag));
        if (existing) return existing;
        set((s) => ({ tags: [...s.tags, tag] }));
        return tag;
      },
      removeTag: (tag) =>
        set((s) => ({ tags: s.tags.filter((t) => !same(t, tag)), recent: s.recent.filter((t) => !same(t, tag)) })),
      markUsed: (tag) => set((s) => ({ recent: [tag, ...s.recent.filter((t) => !same(t, tag))].slice(0, 12) })),
    }),
    {
      name: 'lockin-session-tags',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);

/** Tags ordered with recently used ones first */
export function orderedTags(tags: string[], recent: string[]): string[] {
  const rec = recent.filter((r) => tags.some((t) => same(t, r)));
  return [...rec, ...tags.filter((t) => !rec.some((r) => same(r, t)))];
}
