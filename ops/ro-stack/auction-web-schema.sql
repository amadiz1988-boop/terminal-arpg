-- SOURCE ONLY. Explicit governed migration; never executed at Dashboard startup.
CREATE TABLE IF NOT EXISTS web_auction_player (
  char_id INT UNSIGNED NOT NULL PRIMARY KEY
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS web_auction_watch (
  char_id INT UNSIGNED NOT NULL,
  kind VARCHAR(8) NOT NULL,
  target_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY(char_id,kind,target_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS web_auction_text_request (
  char_id INT UNSIGNED NOT NULL,
  request_id CHAR(36) NOT NULL,
  payload_hash CHAR(64) NOT NULL,
  kind VARCHAR(8) NOT NULL,
  day_key INT UNSIGNED NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  receipt_json TEXT NOT NULL,
  PRIMARY KEY(char_id,request_id),
  KEY text_quota(char_id,kind,day_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
