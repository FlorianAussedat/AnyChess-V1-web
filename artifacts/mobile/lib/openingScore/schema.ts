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
  CREATE TABLE IF NOT EXISTS score_event_conflicts (
    attempt_id TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (attempt_id, sequence, payload)
  );
  CREATE VIEW IF NOT EXISTS score_effective_events AS
    SELECT e.* FROM score_events e WHERE NOT EXISTS (
      SELECT 1 FROM score_event_conflicts c
      WHERE c.attempt_id = e.attempt_id AND c.sequence = e.sequence
    );
  CREATE TABLE IF NOT EXISTS score_restore_state (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS score_restore_events (
    restore_id TEXT NOT NULL,
    attempt_id TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    episode_id TEXT NOT NULL,
    file_id TEXT, path_id TEXT, date INTEGER NOT NULL, mode TEXT NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY (restore_id, attempt_id, sequence)
  );
  CREATE TABLE IF NOT EXISTS score_restore_safety (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    restore_id TEXT NOT NULL,
    checkpoint TEXT NOT NULL,
    binding TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS score_restore_safety_events AS SELECT * FROM score_events WHERE 0;
  CREATE TABLE IF NOT EXISTS score_restore_safety_conflicts AS SELECT * FROM score_event_conflicts WHERE 0;
  CREATE TABLE IF NOT EXISTS score_workspace_binding (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    generation INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS score_received_events (
    generation INTEGER NOT NULL,
    attempt_id TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    PRIMARY KEY (generation, attempt_id, sequence)
  );
  CREATE TABLE IF NOT EXISTS score_sync_checkpoint (
    generation INTEGER PRIMARY KEY,
    uploaded_rowid INTEGER NOT NULL DEFAULT 0,
    received_cursor TEXT NOT NULL DEFAULT '0'
  );
  CREATE INDEX IF NOT EXISTS score_line ON score_events(file_id, path_id, date);
  CREATE INDEX IF NOT EXISTS score_date ON score_events(date);
  CREATE INDEX IF NOT EXISTS score_mode ON score_events(mode,date);
  CREATE INDEX IF NOT EXISTS score_episode ON score_events(episode_id);
  CREATE TABLE IF NOT EXISTS score_results (
    id TEXT PRIMARY KEY,
    episode_id TEXT NOT NULL,
    file_id TEXT NOT NULL,
    path_id TEXT NOT NULL,
    accounted_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL,
    mode TEXT NOT NULL,
    payload TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS score_results_accounted ON score_results(accounted_at);
  CREATE INDEX IF NOT EXISTS score_results_line ON score_results(file_id, path_id, accounted_at);
  CREATE TABLE IF NOT EXISTS score_projection_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    rebuilt_at INTEGER NOT NULL,
    event_count INTEGER NOT NULL
  );
`;

export const INSERT_SCORE_EVENT = `INSERT OR IGNORE INTO score_events
  (attempt_id, sequence, episode_id, file_id, path_id, date, mode, payload)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;

export const UPSERT_SCORE_RESULT = `INSERT OR REPLACE INTO score_results
  (id, episode_id, file_id, path_id, accounted_at, ended_at, mode, payload)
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
