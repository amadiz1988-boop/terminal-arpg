-- G8L-211 NPC story progress (npc-story.mjs). Additive and idempotent; progress follows the character.
-- rev: every save names the revision it read, so a save that timed out and lands late can never undo a newer one.
-- asked: bit n is question q(n+1) of that NPC, so questions go up to q32.
-- seen: cutscenes already watched; reserved for the cutscene package so the table never has to change again. Nothing writes it yet.
-- Rollback: sql/rollback/019-npc-story-rollback.sql (turn the feature off first; it deletes all story progress).
CREATE TABLE IF NOT EXISTS web_story_progress (
  char_id INT UNSIGNED NOT NULL PRIMARY KEY,
  run SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  clues JSON NOT NULL,
  choices JSON NOT NULL,
  endings JSON NOT NULL,
  seen JSON NOT NULL DEFAULT '[]',
  rev INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS web_story_asked (
  char_id INT UNSIGNED NOT NULL,
  town CHAR(3) NOT NULL,
  npc SMALLINT UNSIGNED NOT NULL,
  asked INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (char_id, town, npc)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
