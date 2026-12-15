-- Replay playlists shared by link. A user's shared playlist is a copy of a replay playlist that lives
-- on its creator's computer, which the creator's app updates as the local playlist changes. A
-- league's holds every game of the league; its games aren't stored, since they're already known.
CREATE TABLE shared_replay_playlists (
  id UUID PRIMARY KEY DEFAULT sb_uuid(),
  name TEXT NOT NULL,
  created_by INTEGER REFERENCES users (id) ON DELETE CASCADE,
  league_id UUID UNIQUE REFERENCES leagues (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Whether the playlist is listed for everyone to browse, rather than only reachable by its link.
  is_public BOOLEAN NOT NULL DEFAULT false,
  -- Whether results are hidden from viewers until they ask to see them.
  hide_results BOOLEAN NOT NULL DEFAULT false,
  -- Whether all of the games are shown as best-of series.
  has_series BOOLEAN NOT NULL DEFAULT false,
  -- Markdown written by the creator, which is shown with the games embedded in it.
  page TEXT,
  CONSTRAINT shared_replay_playlists_owner_check CHECK (num_nonnulls(created_by, league_id) = 1)
);

CREATE INDEX shared_replay_playlists_created_by_index ON shared_replay_playlists (created_by);

-- Serves the list of public playlists, most recently updated first.
CREATE INDEX shared_replay_playlists_public_index ON shared_replay_playlists (updated_at DESC, id)
WHERE is_public;

CREATE TABLE shared_replay_playlist_games (
  playlist_id UUID NOT NULL REFERENCES shared_replay_playlists (id) ON DELETE CASCADE,
  game_id UUID NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  -- Set on the first game of a series if the playlist's creator chose how many games it's played
  -- over at most. The lengths of other series are worked out from their games.
  best_of SMALLINT CHECK (best_of BETWEEN 1 AND 9 AND best_of % 2 = 1),
  -- The series the game was added to the playlist as, which keeps its games together even if the
  -- rest of the playlist isn't grouped into series. Unique only within the playlist. The format is
  -- the same for all of the series' games: how many games it's played over at most (for one with no
  -- set length, how many were played), whether all of them are played whatever the score, and
  -- whether it had no set length.
  series_id UUID,
  series_best_of SMALLINT CHECK (series_best_of BETWEEN 1 AND 99),
  series_play_all BOOLEAN NOT NULL DEFAULT false,
  series_no_set_length BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (playlist_id, game_id),
  CONSTRAINT shared_replay_playlist_games_series_check
  CHECK (num_nonnulls(series_id, series_best_of) != 1)
);

CREATE INDEX shared_replay_playlist_games_game_id_index ON shared_replay_playlist_games (game_id);

-- The shared playlists that users saved to find again, regardless of who created them.
CREATE TABLE shared_replay_playlist_bookmarks (
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  playlist_id UUID NOT NULL REFERENCES shared_replay_playlists (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, playlist_id)
);

CREATE INDEX shared_replay_playlist_bookmarks_playlist_id_index
ON shared_replay_playlist_bookmarks (playlist_id);

-- Reports of shared playlists whose name or page breaks the rules.
CREATE TABLE shared_replay_playlist_reports (
  id UUID PRIMARY KEY DEFAULT sb_uuid(),
  -- Null once the playlist is gone. The name and creator are stored separately so that deleting or
  -- renaming the playlist doesn't take away what was reported.
  playlist_id UUID REFERENCES shared_replay_playlists (id) ON DELETE SET NULL,
  reported_name TEXT NOT NULL,
  reported_user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  reporter_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  details TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  resolver_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
  -- What the resolver decided. Text so that adding an outcome is a code-only change.
  resolution TEXT,

  -- resolver_id is left out because it becomes null when the resolver's account is removed.
  CONSTRAINT shared_replay_playlist_reports_resolution_consistent
  CHECK ((resolved_at IS NULL) = (resolution IS NULL))
);

-- A user can report a playlist again only after their last report was handled, e.g. because it was
-- renamed since.
CREATE UNIQUE INDEX shared_replay_playlist_reports_pending_unique
ON shared_replay_playlist_reports (reporter_id, playlist_id) WHERE resolved_at IS NULL;

CREATE INDEX shared_replay_playlist_reports_unresolved_index
ON shared_replay_playlist_reports (created_at DESC) WHERE resolved_at IS NULL;

CREATE INDEX shared_replay_playlist_reports_playlist_id_index
ON shared_replay_playlist_reports (playlist_id);
