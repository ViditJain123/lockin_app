-- Stories: an Apple Music song that plays with the story.
--
-- The song is never part of the video file. Viewers' phones stream it from
-- Apple: the full song (from start_ms) for Apple Music subscribers, the 30s
-- preview for everyone else.
--
-- Shape: {"provider":"apple_music","id":"…","title":"…","artist":"…",
--         "artworkUrl":"…","previewUrl":"…","url":"…","startMs":0,"durationMs":0}

ALTER TABLE stories ADD COLUMN IF NOT EXISTS music JSONB;

ALTER TABLE stories DROP CONSTRAINT IF EXISTS stories_music_shape;
ALTER TABLE stories ADD CONSTRAINT stories_music_shape
  CHECK (
    music IS NULL
    OR (
      jsonb_typeof(music) = 'object'
      AND music->>'provider' = 'apple_music'
      AND coalesce(music->>'id', '') <> ''
      AND octet_length(music::text) <= 2048
    )
  );
