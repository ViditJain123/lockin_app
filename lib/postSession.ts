/**
 * Final step of the post-recording flow: make the edited video the session's
 * timelapse, attach the tag + note, and optionally post it as a story.
 */
import * as FileSystem from 'expo-file-system/legacy';
import * as VideoThumbnails from 'expo-video-thumbnails';

import { useFriendsStore } from '@/store/useFriendsStore';
import { isAppleMusic, usePostSessionStore } from '@/store/usePostSessionStore';
import { useSessionStore } from '@/store/useSessionStore';
import { useTagStore } from '@/store/useTagStore';
import { flushGallery, resolveUri, useVideoGalleryStore } from '@/store/useVideoGalleryStore';

import type { StoryMusic } from './appleMusic';
import { posthog } from './posthog';

/** Moves a rendered temp video into Documents/timelapses/ and points the recording at it. */
async function adoptRenderedVideo(recordingId: string, originalUri: string, renderedUri: string): Promise<string> {
  if (renderedUri === originalUri) return originalUri;
  const dir = `${FileSystem.documentDirectory}timelapses/`;
  let name = `timelapse_${Math.floor(Date.now() / 1000)}.mp4`;
  if ((await FileSystem.getInfoAsync(dir + name)).exists) name = `timelapse_${Math.floor(Date.now() / 1000)}_e.mp4`;
  await FileSystem.moveAsync({ from: renderedUri, to: dir + name });

  const gallery = useVideoGalleryStore.getState();
  const rec = gallery.recordings.find((r) => r.id === recordingId);
  let thumbnailUri = rec?.thumbnailUri ?? null;
  try {
    const thumb = await VideoThumbnails.getThumbnailAsync(dir + name, { time: 0 });
    const thumbsDir = `${FileSystem.documentDirectory}thumbnails/`;
    await FileSystem.makeDirectoryAsync(thumbsDir, { intermediates: true }).catch(() => {});
    const thumbName = `${recordingId}_${Date.now()}.jpg`;
    await FileSystem.copyAsync({ from: thumb.uri, to: thumbsDir + thumbName });
    if (thumbnailUri) FileSystem.deleteAsync(resolveUri(thumbnailUri), { idempotent: true }).catch(() => {});
    thumbnailUri = `thumbnails/${thumbName}`;
  } catch {}

  gallery.updateRecording(recordingId, { videoUri: `timelapses/${name}`, thumbnailUri });
  await flushGallery().catch(() => {});
  // The edited copy replaces the original
  FileSystem.deleteAsync(originalUri, { idempotent: true }).catch(() => {});
  return dir + name;
}

export async function completeSession({ post }: { post: boolean }): Promise<string> {
  const { draft, patchDraft } = usePostSessionStore.getState();
  if (!draft) throw new Error('No session to save');

  const choice = usePostSessionStore.getState().edits.music;
  const music: StoryMusic | undefined = isAppleMusic(choice)
    ? {
        provider: 'apple_music',
        id: choice.appleMusic.id,
        title: choice.title,
        artist: choice.artist,
        artworkUrl: choice.appleMusic.artworkUrl || undefined,
        previewUrl: choice.appleMusic.previewUrl || undefined,
        url: choice.appleMusic.url || undefined,
        startMs: Math.max(0, Math.round(choice.startMs)),
        durationMs: choice.appleMusic.durationMs || undefined,
      }
    : undefined;

  const finalUri = await adoptRenderedVideo(draft.recordingId, draft.originalUri, draft.renderedUri ?? draft.originalUri);
  const tag = draft.tag ?? undefined;
  const note = draft.note.trim() || undefined;

  useVideoGalleryStore.getState().updateRecording(draft.recordingId, { tag, note, music });
  await flushGallery().catch(() => {});
  useSessionStore.getState().updateSession(draft.recordingId, { tag, note });
  if (tag) useTagStore.getState().markUsed(tag);

  // Later steps work from the final file; the original may be gone now
  patchDraft({ originalUri: finalUri, renderedUri: finalUri });

  posthog.capture('session_saved', {
    posted: post,
    has_tag: !!tag,
    has_note: !!note,
    edited: finalUri !== draft.originalUri,
    apple_music: !!music,
  });

  if (post) {
    // Runs in the background; the share screen shows its progress
    useFriendsStore.getState().postStory({
      id: draft.recordingId,
      videoUri: finalUri,
      durationSeconds: draft.lockedInSeconds,
      tag,
      note,
      music,
    });
  }
  return finalUri;
}
