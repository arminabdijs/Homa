PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS playback_devices (
  uid TEXT NOT NULL,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL DEFAULT 'Unknown device',
  device_type TEXT NOT NULL DEFAULT 'unknown',
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  revoked_at INTEGER,
  PRIMARY KEY (uid, device_id)
);

CREATE INDEX IF NOT EXISTS idx_playback_devices_uid_last_seen
  ON playback_devices(uid, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS playback_progress (
  uid TEXT NOT NULL,
  video_id TEXT NOT NULL,
  position_sec REAL NOT NULL DEFAULT 0,
  duration_sec REAL NOT NULL DEFAULT 0,
  percent_watched REAL NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'paused',
  revision INTEGER NOT NULL DEFAULT 1,
  last_event_id TEXT NOT NULL,
  last_device_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (uid, video_id)
);

CREATE INDEX IF NOT EXISTS idx_playback_progress_uid_updated
  ON playback_progress(uid, updated_at DESC);

CREATE TABLE IF NOT EXISTS playback_events (
  uid TEXT NOT NULL,
  event_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  video_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  position_sec REAL NOT NULL,
  duration_sec REAL NOT NULL,
  expected_revision INTEGER NOT NULL,
  result_revision INTEGER,
  outcome TEXT NOT NULL DEFAULT 'accepted',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (uid, event_id)
);

CREATE INDEX IF NOT EXISTS idx_playback_events_uid_created
  ON playback_events(uid, created_at DESC);

CREATE TABLE IF NOT EXISTS playback_sessions (
  uid TEXT NOT NULL,
  device_id TEXT NOT NULL,
  video_id TEXT NOT NULL,
  status TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (uid, device_id)
);

CREATE INDEX IF NOT EXISTS idx_playback_sessions_uid_updated
  ON playback_sessions(uid, updated_at DESC);
