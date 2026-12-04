-- Stories: what the session was for, and a short note.
--
-- Set on the save-session screen before posting. Friends see the tag and the
-- note in the story viewer. Both are optional.

ALTER TABLE stories ADD COLUMN IF NOT EXISTS tag  TEXT;
ALTER TABLE stories ADD COLUMN IF NOT EXISTS note TEXT;

ALTER TABLE stories DROP CONSTRAINT IF EXISTS stories_tag_length;
ALTER TABLE stories ADD CONSTRAINT stories_tag_length
  CHECK (tag IS NULL OR char_length(tag) BETWEEN 1 AND 32);

ALTER TABLE stories DROP CONSTRAINT IF EXISTS stories_note_length;
ALTER TABLE stories ADD CONSTRAINT stories_note_length
  CHECK (note IS NULL OR char_length(note) <= 280);
