-- Keeps the best-of series that lobbies played after the lobby closes, so the games of one can be
-- found together later. A series is written once its first game launches, and again every time it
-- changes, until it ends.
CREATE TABLE lobby_series (
  id UUID PRIMARY KEY,
  -- The lobby's host when the series started. NULL once their account is gone.
  host_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
  title TEXT,
  -- NULL for a series with no set length, which ran until the host ended it.
  length SMALLINT CHECK (length BETWEEN 1 AND 99),
  play_all BOOLEAN NOT NULL DEFAULT false,
  -- The rest is what the lobby showed about the series (`LobbyBestOfJson`): the two sides (the
  -- people playing for each, as they last stood), their names (absent when neither had one), the
  -- games and the results the host added, and how it ended (absent while it's running).
  sides JSONB NOT NULL,
  side_names JSONB,
  games JSONB NOT NULL,
  outcome JSONB,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (NOT play_all OR length IS NOT NULL)
);

-- Which series each game was launched as part of. A game is in at most one.
CREATE TABLE lobby_series_games (
  game_id UUID PRIMARY KEY REFERENCES games (id) ON DELETE CASCADE,
  series_id UUID NOT NULL REFERENCES lobby_series (id) ON DELETE CASCADE
);
CREATE INDEX lobby_series_games_series_id_index ON lobby_series_games (series_id);
