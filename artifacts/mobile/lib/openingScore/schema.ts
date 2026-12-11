export const SCORE_SCHEMA = `
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS score_meta (started INTEGER NOT NULL);
  INSERT INTO score_meta SELECT CAST(strftime('%s','now') AS INTEGER) * 1000
    WHERE NOT EXISTS (SELECT 1 FROM score_meta);
  CREATE TABLE IF NOT EXISTS score_events (
    attempt_id TEXT NOT NULL, sequence INTEGER NOT NULL, episode_id TEXT NOT NULL,
    file_id TEXT, path_id TEXT, date INTEGER NOT NULL, mode TEXT NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY (attempt_id, sequence)
  );
  CREATE INDEX IF NOT EXISTS score_line ON score_events(file_id, path_id, date);
  CREATE INDEX IF NOT EXISTS score_date ON score_events(date);
  CREATE INDEX IF NOT EXISTS score_mode ON score_events(mode,date);
  CREATE INDEX IF NOT EXISTS score_episode ON score_events(episode_id);
`;

export const INSERT_SCORE_EVENT = `INSERT OR IGNORE INTO score_events
  (attempt_id, sequence, episode_id, file_id, path_id, date, mode, payload)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;

export const FIND_SCORE_EPISODE = `
  SELECT first.episode_id FROM score_events AS first
  WHERE first.file_id = ? AND first.path_id = ?
    AND json_extract(first.payload, '$.kind') = 'start'
    AND json_extract(first.payload, '$.line.contentRevision') = ?
    AND (
      EXISTS (
        SELECT 1 FROM score_events AS recent
        WHERE recent.episode_id = first.episode_id AND recent.date >= ?
      ) OR (
        first.mode = ? AND NOT EXISTS (
          SELECT 1 FROM score_events AS departure
          WHERE departure.episode_id = first.episode_id AND departure.date >= first.date
            AND json_extract(departure.payload, '$.kind') = 'leave'
        )
      )
    )
  ORDER BY first.date DESC, first.episode_id DESC LIMIT 1
`;
