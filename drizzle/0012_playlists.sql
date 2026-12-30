CREATE TABLE playlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listener_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE playlist_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  playlist_id INTEGER NOT NULL,
  track_title TEXT NOT NULL,
  project TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX playlists_listener ON playlists(listener_id);
CREATE INDEX playlist_items_playlist ON playlist_items(playlist_id);
