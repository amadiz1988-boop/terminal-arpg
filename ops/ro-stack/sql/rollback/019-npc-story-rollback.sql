-- G8L-211 rollback of 019-npc-story.sql. This deletes every character's story progress.
-- Not needed to switch the feature off: set "enabled": false in <runtime>/npc-story/config.json and reload the settings; progress stays.
-- Before running it: feature off, and a dump of both tables taken.
DROP TABLE IF EXISTS web_story_asked;
DROP TABLE IF EXISTS web_story_progress;
