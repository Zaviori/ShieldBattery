import type { Database as SqliteDatabase, Statement } from 'better-sqlite3'
// The win32-x64 subpath (rather than the default entrypoint) pins the exact N-API prebuild we
// ship: better-sqlite3's platform entrypoints require their `.node` statically, which is what lets
// the build see the addon and copy it next to the bundle. The default entrypoint resolves its
// addon dynamically, so a build would silently drop it and the packaged app would fail to load.
import Database from 'better-sqlite3/win32-x64'
import path from 'node:path'
import {
  collectPlaylistSeries,
  PlaylistSeriesInfo,
  toSeriesFormat,
} from '../../common/games/best-of'
import { RaceChar } from '../../common/races'
import {
  RemoteReplayGame,
  ReplayLibraryEntry,
  ReplayLibraryFilters,
  ReplayLibraryPlayer,
  ReplayLibraryQueryResult,
  ReplayPlaylist,
  ReplayPlaylistShare,
  ServerReplay,
} from '../../common/replays-library'
import { makeSbUserId, SbUserId } from '../../common/users/sb-user-id'
import { reorderPlaylistEntries } from './playlist-order'
import { deriveTeamLayout, IndexedReplay } from './replay-parser'
import { buildReplaySqlQuery } from './replay-queries'

const SCHEMA_VERSION = 13

/** Max number of bind parameters per statement; keeps `IN (...)` lists within SQLite limits. */
const MAX_IN_PARAMS = 900

interface DbReplayRow {
  id: number
  path: string
  file_mtime: number | null
  file_size: number | null
  content_hash: string | null
  game_time: number | null
  map_name: string | null
  game_type: number | null
  duration_frames: number | null
  sb_game_id: string | null
  parse_error: number
  team_size: number | null
  matchup: string | null
  bookmarked_at: number | null
  is_remote: number
  /** Only selected when querying a playlist. */
  series_id?: string | null
  /** Only selected when querying a playlist. */
  series_best_of?: number | null
  /** Only selected when querying a playlist. */
  series_hidden?: number
  /** Only selected when querying a playlist. */
  series_play_all?: number
  /** Only selected when querying a playlist. */
  series_no_set_length?: number
  server_replay_id: string | null
  server_replay_hash: string | null
}

interface DbPlayerRow {
  replay_id: number
  slot: number | null
  team: number | null
  name: string | null
  race: string | null
  is_computer: number | null
  sb_user_id: number | null
}

/** Existing index state for a path, used when reconciling the on-disk folder with the DB. */
export interface ExistingReplayInfo {
  id: number
  fileMtime: number | null
  fileSize: number | null
  contentHash: string | null
}

/**
 * A better-sqlite3-backed index of local replay files. Synchronous by nature (that's how
 * better-sqlite3 works), so all methods return their results directly.
 */
export class ReplayDb {
  private readonly db: SqliteDatabase

  private readonly getIdByPathStmt: Statement
  private readonly insertReplayStmt: Statement
  private readonly updateReplayByIdStmt: Statement
  private readonly insertRemoteReplayStmt: Statement
  private readonly findRemoteReplayStmt: Statement
  private readonly movePlaylistEntriesStmt: Statement
  private readonly keepBookmarkStmt: Statement
  private readonly deleteUnusedRemoteReplaysStmt: Statement
  private readonly setEntrySeriesStmt: Statement
  private readonly getEntrySeriesStmt: Statement
  private readonly showSeriesResultsStmt: Statement
  private readonly getHiddenEntriesStmt: Statement
  private readonly setServerReplayStmt: Statement
  private readonly insertPlayerStmt: Statement
  private readonly deleteReplayByIdStmt: Statement
  private readonly deletePlayersByReplayIdStmt: Statement
  private readonly updateReplayFileStmt: Statement
  private readonly bookmarkStmt: Statement
  private readonly unbookmarkStmt: Statement
  private readonly getBookmarkedCountStmt: Statement
  private readonly findReplayIdByGameIdStmt: Statement
  private readonly listPlaylistsStmt: Statement
  private readonly insertPlaylistStmt: Statement
  private readonly getMaxPlaylistPositionStmt: Statement
  private readonly renamePlaylistStmt: Statement
  private readonly deletePlaylistStmt: Statement
  private readonly getMaxEntryPositionStmt: Statement
  private readonly insertPlaylistEntryStmt: Statement
  private readonly getPlaylistEntryIdsStmt: Statement
  private readonly deletePlaylistEntryStmt: Statement
  private readonly updateEntryPositionStmt: Statement
  private readonly getPlaylistsForReplayStmt: Statement
  private readonly getPlaylistsHoldingAllStmt: Statement
  private readonly listPlaylistSharesStmt: Statement
  private readonly getPlaylistGamesStmt: Statement
  private readonly insertPlaylistShareStmt: Statement
  private readonly updatePlaylistShareStmt: Statement
  private readonly deletePlaylistShareStmt: Statement

  private readonly upsertTxn: (record: IndexedReplay) => void
  private readonly deleteTxn: (paths: string[]) => void
  private readonly setBookmarkedTxn: (replayIds: number[], bookmarked: boolean) => number[]
  private readonly addToPlaylistTxn: (
    playlistId: number,
    replayIds: number[],
    fromPlaylistId?: number,
  ) => number[]
  private readonly addGamesToPlaylistTxn: (
    playlistId: number,
    games: ReadonlyArray<RemoteReplayGame>,
    series?: PlaylistSeriesInfo,
  ) => number[]
  private readonly removeFromPlaylistTxn: (playlistId: number, replayIds: number[]) => void
  private readonly movePlaylistEntryTxn: (
    playlistId: number,
    replayId: number,
    toIndex: number,
  ) => void

  constructor(dbPath: string) {
    this.db = new Database(dbPath)
    try {
      this.db.pragma('journal_mode = WAL')
      this.db.pragma('foreign_keys = ON')
      this.migrate()
    } catch (err) {
      // If the file can't be opened or migrated (corruption, a schema from an incompatible build,
      // etc.), close the handle before rethrowing so the caller can delete and rebuild the index —
      // Windows keeps the file locked while it's open. The index is a pure, rebuildable cache of the
      // replay folder, so recreating it from scratch loses nothing.
      this.db.close()
      throw err
    }

    this.getIdByPathStmt = this.db.prepare('SELECT id FROM replays WHERE path = ?')
    this.insertReplayStmt = this.db.prepare(`
      INSERT INTO replays (
        path, file_mtime, file_size, content_hash, game_time, map_name, game_type,
        duration_frames, sb_game_id, parse_error, team_size, matchup
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    // Deliberately omits `bookmarked_at`: a reparse (see `upsertTxn`) updates a row in place so the
    // user's bookmark (and, via the stable id, playlist memberships) survive the reparse.
    this.updateReplayByIdStmt = this.db.prepare(`
      UPDATE replays SET
        path = ?, file_mtime = ?, file_size = ?, content_hash = ?, game_time = ?, map_name = ?,
        game_type = ?, duration_frames = ?, sb_game_id = ?, parse_error = ?, team_size = ?,
        matchup = ?
      WHERE id = ?
    `)
    this.insertRemoteReplayStmt = this.db.prepare(`
      INSERT INTO replays (
        path, game_time, map_name, game_type, duration_frames, sb_game_id, team_size, matchup,
        is_remote
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `)
    this.findRemoteReplayStmt = this.db.prepare(
      'SELECT id, bookmarked_at FROM replays WHERE sb_game_id = ? AND is_remote = 1',
    )
    this.movePlaylistEntriesStmt = this.db.prepare(
      'UPDATE OR IGNORE playlist_entries SET replay_id = ? WHERE replay_id = ?',
    )
    this.keepBookmarkStmt = this.db.prepare(
      'UPDATE replays SET bookmarked_at = COALESCE(bookmarked_at, ?) WHERE id = ?',
    )
    this.deleteUnusedRemoteReplaysStmt = this.db.prepare(`
      DELETE FROM replays
      WHERE is_remote = 1 AND bookmarked_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM playlist_entries pe WHERE pe.replay_id = replays.id)
    `)
    this.setEntrySeriesStmt = this.db.prepare(`
      UPDATE playlist_entries
      SET series_id = ?, series_best_of = ?, series_play_all = ?, series_no_set_length = ?,
        series_hidden = ?
      WHERE playlist_id = ? AND replay_id = ?
    `)
    this.getEntrySeriesStmt = this.db.prepare(`
      SELECT replay_id AS replayId, series_id AS seriesId, series_best_of AS bestOf,
        series_play_all AS playAll, series_no_set_length AS noSetLength, series_hidden AS hidden
      FROM playlist_entries
      WHERE playlist_id = ? AND series_id IS NOT NULL
    `)
    this.showSeriesResultsStmt = this.db.prepare(
      'UPDATE playlist_entries SET series_hidden = 0 WHERE playlist_id = ? AND series_id = ?',
    )
    this.getHiddenEntriesStmt = this.db.prepare(`
      SELECT r.*, pe.series_id, pe.series_best_of, pe.series_play_all, pe.series_no_set_length,
        pe.series_hidden
      FROM playlist_entries pe
      INNER JOIN replays r ON r.id = pe.replay_id
      WHERE pe.playlist_id = ? AND pe.series_hidden = 1
      ORDER BY pe.position
    `)
    this.setServerReplayStmt = this.db.prepare(`
      UPDATE replays SET server_replay_id = ?, server_replay_hash = ?
      WHERE sb_game_id = ? AND is_remote = 1
    `)
    this.insertPlayerStmt = this.db.prepare(`
      INSERT INTO replay_players (replay_id, slot, team, name, race, is_computer, sb_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    this.deleteReplayByIdStmt = this.db.prepare('DELETE FROM replays WHERE id = ?')
    this.deletePlayersByReplayIdStmt = this.db.prepare(
      'DELETE FROM replay_players WHERE replay_id = ?',
    )
    this.updateReplayFileStmt = this.db.prepare(
      'UPDATE replays SET path = ?, file_mtime = ? WHERE id = ?',
    )
    // Both bookmark statements are guarded on the current state, so `changes` reports whether the
    // call actually flipped anything (a re-bookmark also keeps the original bookmark time).
    this.bookmarkStmt = this.db.prepare(
      'UPDATE replays SET bookmarked_at = ? WHERE id = ? AND bookmarked_at IS NULL',
    )
    this.unbookmarkStmt = this.db.prepare(
      'UPDATE replays SET bookmarked_at = NULL WHERE id = ? AND bookmarked_at IS NOT NULL',
    )
    this.getBookmarkedCountStmt = this.db.prepare(
      'SELECT COUNT(*) AS count FROM replays WHERE bookmarked_at IS NOT NULL',
    )
    this.findReplayIdByGameIdStmt = this.db.prepare(
      `SELECT id FROM replays WHERE sb_game_id = ? AND is_remote = 0
       ORDER BY parse_error ASC, id ASC LIMIT 1`,
    )

    this.listPlaylistsStmt = this.db.prepare(`
      SELECT p.id, p.name,
        CASE WHEN MAX(pe.series_hidden) = 1 THEN NULL ELSE COUNT(pe.replay_id) END AS count
      FROM playlists p
      LEFT JOIN playlist_entries pe ON pe.playlist_id = p.id
      GROUP BY p.id
      ORDER BY p.position
    `)
    this.insertPlaylistStmt = this.db.prepare(
      'INSERT INTO playlists (name, position, created_at) VALUES (?, ?, ?)',
    )
    this.getMaxPlaylistPositionStmt = this.db.prepare(
      'SELECT MAX(position) AS maxPosition FROM playlists',
    )
    this.renamePlaylistStmt = this.db.prepare('UPDATE playlists SET name = ? WHERE id = ?')
    this.deletePlaylistStmt = this.db.prepare('DELETE FROM playlists WHERE id = ?')
    this.getMaxEntryPositionStmt = this.db.prepare(
      'SELECT MAX(position) AS maxPosition FROM playlist_entries WHERE playlist_id = ?',
    )
    this.insertPlaylistEntryStmt = this.db.prepare(
      'INSERT INTO playlist_entries (playlist_id, replay_id, position, added_at) VALUES (?, ?, ?, ?)',
    )
    this.getPlaylistEntryIdsStmt = this.db.prepare(
      'SELECT replay_id FROM playlist_entries WHERE playlist_id = ? ORDER BY position',
    )
    this.deletePlaylistEntryStmt = this.db.prepare(
      'DELETE FROM playlist_entries WHERE playlist_id = ? AND replay_id = ?',
    )
    this.updateEntryPositionStmt = this.db.prepare(
      'UPDATE playlist_entries SET position = ? WHERE playlist_id = ? AND replay_id = ?',
    )
    this.getPlaylistsForReplayStmt = this.db.prepare(`
      SELECT p.id, p.name
      FROM playlists p
      INNER JOIN playlist_entries pe ON pe.playlist_id = p.id
      WHERE pe.replay_id = ?
      ORDER BY p.position
    `)
    this.getPlaylistsHoldingAllStmt = this.db.prepare(`
      WITH ids AS (SELECT DISTINCT value AS id FROM json_each(?))
      SELECT pe.playlist_id AS id
      FROM playlist_entries pe
      INNER JOIN ids ON ids.id = pe.replay_id
      GROUP BY pe.playlist_id
      HAVING COUNT(*) = (SELECT COUNT(*) FROM ids)
      ORDER BY pe.playlist_id
    `)
    this.listPlaylistSharesStmt = this.db.prepare(`
      SELECT s.shared_id AS sharedId, s.synced_content AS syncedContent, p.id AS playlistId, p.name
      FROM playlist_shares s
      LEFT JOIN playlists p ON p.id = s.playlist_id
      WHERE s.user_id = ?
    `)
    this.getPlaylistGamesStmt = this.db.prepare(`
      SELECT r.sb_game_id AS gameId, pe.series_id AS seriesId, pe.series_best_of AS seriesBestOf,
        pe.series_play_all AS seriesPlayAll, pe.series_no_set_length AS seriesNoSetLength
      FROM playlist_entries pe
      INNER JOIN replays r ON r.id = pe.replay_id
      WHERE pe.playlist_id = ? AND r.sb_game_id IS NOT NULL AND r.parse_error = 0
      ORDER BY pe.position
    `)
    this.insertPlaylistShareStmt = this.db.prepare(
      'INSERT INTO playlist_shares (shared_id, playlist_id, user_id, synced_content) VALUES (?, ?, ?, ?)',
    )
    this.updatePlaylistShareStmt = this.db.prepare(
      'UPDATE playlist_shares SET synced_content = ? WHERE shared_id = ?',
    )
    this.deletePlaylistShareStmt = this.db.prepare(
      'DELETE FROM playlist_shares WHERE shared_id = ?',
    )

    // Every write transaction here uses BEGIN IMMEDIATE (`.immediate`). The index file can be
    // open in several app instances at once (they all watch the same replay folders), and a
    // default/deferred transaction that reads before its first write only tries to take the write
    // lock at that first write — an upgrade SQLite refuses *instantly* with SQLITE_BUSY, without
    // consulting the busy timeout, whenever another connection wrote in the meantime. Taking the
    // write lock up front makes concurrent writers queue on the busy timeout (better-sqlite3
    // defaults it to 5s) instead of failing.
    this.upsertTxn = this.db.transaction((record: IndexedReplay) => {
      const existing = this.getIdByPathStmt.get(record.path) as { id: number } | undefined
      let id: number
      if (existing) {
        // Update the row in place (rather than delete + reinsert) so it keeps its id. That id is
        // what preserves the user's curation across a reparse: `bookmarked_at` isn't in the update, and
        // a stable id means `playlist_entries` (FK ON DELETE CASCADE) aren't dropped. A delete +
        // reinsert would silently wipe both on any reparse -- e.g. a bare mtime touch, or a future
        // parser bump that clears `file_mtime` to force a full reparse (as the v5 migration did).
        id = existing.id
        this.updateReplayByIdStmt.run(
          record.path,
          record.fileMtime,
          record.fileSize,
          record.contentHash,
          record.gameTime,
          record.mapName,
          record.gameType,
          record.durationFrames,
          record.sbGameId ?? null,
          record.parseError ? 1 : 0,
          record.teamSize,
          record.matchup,
          id,
        )
        this.deletePlayersByReplayIdStmt.run(id)
      } else {
        const info = this.insertReplayStmt.run(
          record.path,
          record.fileMtime,
          record.fileSize,
          record.contentHash,
          record.gameTime,
          record.mapName,
          record.gameType,
          record.durationFrames,
          record.sbGameId ?? null,
          record.parseError ? 1 : 0,
          record.teamSize,
          record.matchup,
        )
        id = Number(info.lastInsertRowid)
      }

      this.insertPlayers(id, record.players)

      if (record.sbGameId !== undefined && !record.parseError) {
        this.replaceRemoteReplay(record.sbGameId, id)
      }
    }).immediate

    this.deleteTxn = this.db.transaction((paths: string[]) => {
      for (const p of paths) {
        const row = this.getIdByPathStmt.get(p) as { id: number } | undefined
        if (row) {
          this.deleteReplayByIdStmt.run(row.id)
        }
      }
    }).immediate

    this.setBookmarkedTxn = this.db.transaction((replayIds: number[], bookmarked: boolean) => {
      const now = Date.now()
      const changed = [...new Set(replayIds)].filter(replayId => {
        const info = bookmarked
          ? this.bookmarkStmt.run(now, replayId)
          : this.unbookmarkStmt.run(replayId)
        return info.changes > 0
      })
      this.deleteUnusedRemoteReplaysStmt.run()
      return changed
    }).immediate

    const addToPlaylist = (playlistId: number, replayIds: number[]) => {
      const existingIds = new Set(
        (this.getPlaylistEntryIdsStmt.all(playlistId) as Array<{ replay_id: number }>).map(
          row => row.replay_id,
        ),
      )
      const newIds = [...new Set(replayIds)].filter(id => !existingIds.has(id))
      if (newIds.length === 0) {
        return newIds
      }

      const maxPositionRow = this.getMaxEntryPositionStmt.get(playlistId) as {
        maxPosition: number | null
      }
      let position = maxPositionRow.maxPosition != null ? maxPositionRow.maxPosition + 1 : 0
      const now = Date.now()
      for (const replayId of newIds) {
        this.insertPlaylistEntryStmt.run(playlistId, replayId, position, now)
        position++
      }
      return newIds
    }
    const getEntrySeries = (playlistId: number) =>
      this.getEntrySeriesStmt.all(playlistId) as Array<{
        replayId: number
        seriesId: string
        bestOf: number
        playAll: number
        noSetLength: number
        hidden: number
      }>
    this.addToPlaylistTxn = this.db.transaction(
      (playlistId: number, replayIds: number[], fromPlaylistId?: number) => {
        const newIds = addToPlaylist(playlistId, replayIds)
        if (fromPlaylistId === undefined) {
          return newIds
        }

        const existingSeries = new Map(
          getEntrySeries(playlistId).map(e => [e.seriesId, e.hidden] as const),
        )
        const copied = getEntrySeries(fromPlaylistId).filter(e => replayIds.includes(e.replayId))
        for (const { replayId, seriesId, bestOf, playAll, noSetLength, hidden } of copied) {
          // One game by itself isn't a series, unless it joins the others.
          if (
            existingSeries.has(seriesId) ||
            copied.some(e => e.seriesId === seriesId && e.replayId !== replayId)
          ) {
            this.setEntrySeriesStmt.run(
              seriesId,
              bestOf,
              playAll,
              noSetLength,
              existingSeries.get(seriesId) ?? hidden,
              playlistId,
              replayId,
            )
          }
        }
        return newIds
      },
    ).immediate

    this.addGamesToPlaylistTxn = this.db.transaction(
      (playlistId: number, games: ReadonlyArray<RemoteReplayGame>, series?: PlaylistSeriesInfo) => {
        const replayIds = games.map(
          game => this.findReplayIdByGameId(game.gameId) ?? this.ensureRemoteReplay(game),
        )
        const newIds = addToPlaylist(playlistId, replayIds)
        if (series) {
          for (const replayId of replayIds) {
            this.setEntrySeriesStmt.run(
              series.id,
              series.bestOf,
              series.playAll ? 1 : 0,
              series.noSetLength ? 1 : 0,
              series.isHidden ? 1 : 0,
              playlistId,
              replayId,
            )
          }
        }
        return newIds
      },
    ).immediate

    this.removeFromPlaylistTxn = this.db.transaction((playlistId: number, replayIds: number[]) => {
      for (const replayId of replayIds) {
        this.deletePlaylistEntryStmt.run(playlistId, replayId)
      }

      const remainingIds = (
        this.getPlaylistEntryIdsStmt.all(playlistId) as Array<{ replay_id: number }>
      ).map(row => row.replay_id)
      remainingIds.forEach((replayId, index) => {
        this.updateEntryPositionStmt.run(index, playlistId, replayId)
      })
      this.deleteUnusedRemoteReplaysStmt.run()
    }).immediate

    this.movePlaylistEntryTxn = this.db.transaction(
      (playlistId: number, replayId: number, toIndex: number) => {
        const ids = (
          this.getPlaylistEntryIdsStmt.all(playlistId) as Array<{ replay_id: number }>
        ).map(row => row.replay_id)
        if (!ids.includes(replayId)) {
          return
        }

        const reordered = reorderPlaylistEntries(ids, replayId, toIndex)
        reordered.forEach((id, index) => {
          this.updateEntryPositionStmt.run(index, playlistId, id)
        })
      },
    ).immediate
  }

  // Atomic (SQLite DDL is transactional) so a crash mid-migration rolls back to the previous
  // version instead of leaving a half-applied schema whose re-run fails (e.g. a repeated
  // `ALTER TABLE ... ADD COLUMN` throwing `duplicate column name`); `user_version` participates in
  // the same transaction, so it only advances once every step below has succeeded. Immediate for
  // the same reason as the write transactions in the constructor — two app instances opening a
  // fresh index at once must serialize their migrations rather than fail mid-upgrade.
  private migrate(): void {
    this.db
      .transaction(() => {
        const version = Number(this.db.pragma('user_version', { simple: true }))
        if (version < 1) {
          this.db.exec(`
          CREATE TABLE replays (
            id INTEGER PRIMARY KEY,
            path TEXT UNIQUE NOT NULL,
            file_mtime INTEGER,
            file_size INTEGER,
            content_hash TEXT,
            game_time INTEGER,
            map_name TEXT,
            game_type INTEGER,
            duration_frames INTEGER,
            sb_game_id TEXT,
            parse_error INTEGER NOT NULL DEFAULT 0
          );
          CREATE INDEX idx_replays_game_time ON replays (game_time DESC);

          CREATE TABLE replay_players (
            replay_id INTEGER NOT NULL REFERENCES replays (id) ON DELETE CASCADE,
            slot INTEGER,
            team INTEGER,
            name TEXT,
            race TEXT,
            is_computer INTEGER,
            sb_user_id INTEGER
          );
          CREATE INDEX idx_replay_players_replay_id ON replay_players (replay_id);
        `)
        }
        if (version < 2) {
          // The FTS free-text index was replaced by LIKE-based substring filtering.
          this.db.exec('DROP TABLE IF EXISTS replay_fts')
        }

        if (version < 3) {
          // Every ORDER BY now sorts by parse_error first (to pin unreadable replays last), so the
          // old game_time-only index can no longer serve the common newest-first ordering.
          this.db.exec(`
          DROP INDEX IF EXISTS idx_replays_game_time;
          CREATE INDEX idx_replays_parse_error_game_time ON replays (parse_error, game_time DESC);
        `)
        }

        if (version < 4) {
          // Derived team-layout columns so format/matchup filters run in SQL; values are recomputed
          // from replay_players for pre-v4 rows.
          this.db.exec(`
          ALTER TABLE replays ADD COLUMN team_size INTEGER;
          ALTER TABLE replays ADD COLUMN matchup TEXT;
        `)
          this.backfillTeamLayout()
        }

        if (version < 5) {
          // The replay parser changed; every row's file_mtime is cleared so none of them match their
          // file's actual mtime on disk, forcing the next reconcile to reparse every replay
          // (including parse_error rows) with the new parser.
          this.db.exec('UPDATE replays SET file_mtime = NULL')
        }

        if (version < 6) {
          // Bookmarking and local playlists.
          this.db.exec(`
          ALTER TABLE replays ADD COLUMN starred_at INTEGER;

          CREATE TABLE playlists (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            position INTEGER NOT NULL,
            created_at INTEGER NOT NULL
          );

          CREATE TABLE playlist_entries (
            playlist_id INTEGER NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
            replay_id INTEGER NOT NULL REFERENCES replays (id) ON DELETE CASCADE,
            position INTEGER NOT NULL,
            added_at INTEGER NOT NULL,
            PRIMARY KEY (playlist_id, replay_id)
          );
          CREATE INDEX idx_playlist_entries_playlist ON playlist_entries (playlist_id, position);
        `)
        }

        if (version < 7) {
          // Old replays use 0 (not just NON_EXISTING_USER_ID) for empty/observer slots in the
          // ShieldBattery section; rows indexed before the parser learned that need the same
          // treatment so consumers never see a bogus user id.
          this.db.exec('UPDATE replay_players SET sb_user_id = NULL WHERE sb_user_id = 0')
        }

        if (version < 8) {
          // Rename the starring column to match the bookmark terminology used throughout the UI.
          this.db.exec('ALTER TABLE replays RENAME COLUMN starred_at TO bookmarked_at')
        }

        if (version < 9) {
          // Indexing used to record a replay as a parse error when the *database write* failed (e.g.
          // the index briefly locked by another app instance), storing a parse-error row whose
          // mtime/size match the file and thus never gets reparsed. Clearing file_mtime on every
          // parse-error row forces one reparse of them all, recovering any replay that was never
          // actually unreadable; genuinely corrupt ones are simply re-recorded as parse errors.
          this.db.exec('UPDATE replays SET file_mtime = NULL WHERE parse_error = 1')
        }

        if (version < 10) {
          // Links to playlists shared through the server. A share outlives its playlist (with a null
          // `playlist_id`) so that the link can still be removed from the server afterwards.
          this.db.exec(`
          CREATE TABLE playlist_shares (
            shared_id TEXT PRIMARY KEY,
            playlist_id INTEGER REFERENCES playlists (id) ON DELETE SET NULL,
            user_id INTEGER NOT NULL,
            synced_content TEXT NOT NULL,
            UNIQUE (playlist_id, user_id)
          );
        `)
        }

        if (version < 11) {
          // Playlists can hold ShieldBattery games whose replay isn't on this computer, and best-of
          // series that games were added as.
          this.db.exec(`
          ALTER TABLE replays ADD COLUMN is_remote INTEGER NOT NULL DEFAULT 0;
          CREATE UNIQUE INDEX idx_replays_remote_game ON replays (sb_game_id) WHERE is_remote = 1;

          ALTER TABLE playlist_entries ADD COLUMN series_id TEXT;
          ALTER TABLE playlist_entries ADD COLUMN series_best_of INTEGER;
        `)
        }

        if (version < 12) {
          // Series whose results the user doesn't want to see yet, and which replay the server has
          // for games that aren't on this computer.
          this.db.exec(`
          ALTER TABLE playlist_entries ADD COLUMN series_hidden INTEGER NOT NULL DEFAULT 0;

          ALTER TABLE replays ADD COLUMN server_replay_id TEXT;
          ALTER TABLE replays ADD COLUMN server_replay_hash TEXT;
        `)
        }

        if (version < 13) {
          // How series that games were added to playlists as are played, beyond their length.
          this.db.exec(`
          ALTER TABLE playlist_entries ADD COLUMN series_play_all INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE playlist_entries ADD COLUMN series_no_set_length INTEGER NOT NULL DEFAULT 0;
        `)
        }

        if (version < SCHEMA_VERSION) {
          this.db.pragma(`user_version = ${SCHEMA_VERSION}`)
        }
      })
      .immediate()
  }

  /**
   * Populates `team_size`/`matchup` for rows that predate their addition, deriving them from each
   * replay's players via the same `deriveTeamLayout` the parser uses. Replays with no players are
   * left untouched (the columns default to `NULL`).
   *
   * Called from within `migrate()`'s own transaction; the `db.transaction` used below nests inside
   * it, which better-sqlite3 automatically turns into a savepoint rather than a separate
   * transaction, so this doesn't need to change.
   */
  private backfillTeamLayout(): void {
    const playerRows = this.db
      .prepare('SELECT replay_id, team, race FROM replay_players ORDER BY replay_id')
      .all() as Array<Pick<DbPlayerRow, 'replay_id' | 'team' | 'race'>>

    const playersByReplay = new Map<number, ReplayLibraryPlayer[]>()
    for (const row of playerRows) {
      const player: ReplayLibraryPlayer = {
        slot: 0,
        team: row.team ?? 0,
        name: '',
        race: (row.race ?? 'r') as RaceChar,
        isComputer: false,
      }
      const players = playersByReplay.get(row.replay_id)
      if (players) {
        players.push(player)
      } else {
        playersByReplay.set(row.replay_id, [player])
      }
    }

    const updateTeamLayoutStmt = this.db.prepare(
      'UPDATE replays SET team_size = ?, matchup = ? WHERE id = ?',
    )
    const backfillTxn = this.db.transaction(() => {
      for (const [replayId, players] of playersByReplay) {
        const { teamSize, matchup } = deriveTeamLayout(players)
        updateTeamLayoutStmt.run(teamSize, matchup, replayId)
      }
    })
    backfillTxn()
  }

  private insertPlayers(replayId: number, players: ReadonlyArray<ReplayLibraryPlayer>): void {
    for (const p of players) {
      this.insertPlayerStmt.run(
        replayId,
        p.slot,
        p.team,
        p.name,
        p.race,
        p.isComputer ? 1 : 0,
        p.sbUserId ?? null,
      )
    }
  }

  /** Returns the id of the entry for a game whose replay isn't on this computer, adding it first. */
  private ensureRemoteReplay(game: RemoteReplayGame): number {
    const existing = this.findRemoteReplayStmt.get(game.gameId) as { id: number } | undefined
    if (existing) {
      if (game.serverReplay) {
        this.setServerReplay(game.gameId, game.serverReplay)
      }
      return existing.id
    }

    const { teamSize, matchup } = deriveTeamLayout(game.players)
    const info = this.insertRemoteReplayStmt.run(
      `sb-game:${game.gameId}`,
      game.gameTime,
      game.mapName,
      game.gameType,
      game.durationFrames,
      game.gameId,
      teamSize,
      matchup,
    )
    const id = Number(info.lastInsertRowid)
    this.insertPlayers(id, game.players)
    if (game.serverReplay) {
      this.setServerReplay(game.gameId, game.serverReplay)
    }
    return id
  }

  /**
   * Lets an indexed replay file take the place of the entry that its game had before there was a
   * file, including in playlists.
   */
  private replaceRemoteReplay(gameId: string, replayId: number): void {
    const remote = this.findRemoteReplayStmt.get(gameId) as
      | { id: number; bookmarked_at: number | null }
      | undefined
    if (remote) {
      this.movePlaylistEntriesStmt.run(replayId, remote.id)
      this.keepBookmarkStmt.run(remote.bookmarked_at, replayId)
      this.deleteReplayByIdStmt.run(remote.id)
    }
  }

  /** Returns the current index state keyed by file path, for reconciliation. */
  getExistingReplays(): Map<string, ExistingReplayInfo> {
    const rows = this.db
      .prepare(
        'SELECT id, path, file_mtime, file_size, content_hash FROM replays WHERE is_remote = 0',
      )
      .all() as Array<
      Pick<DbReplayRow, 'id' | 'path' | 'file_mtime' | 'file_size' | 'content_hash'>
    >
    const result = new Map<string, ExistingReplayInfo>()
    for (const row of rows) {
      result.set(row.path, {
        id: row.id,
        fileMtime: row.file_mtime,
        fileSize: row.file_size,
        contentHash: row.content_hash,
      })
    }
    return result
  }

  /** Inserts or replaces the index entry for a single replay (keyed by path). */
  upsertReplay(record: IndexedReplay): void {
    this.upsertTxn(record)
  }

  /** Removes the index entries for the given file paths. */
  deleteByPaths(paths: string[]): void {
    if (paths.length > 0) {
      this.deleteTxn(paths)
    }
  }

  /** Points an existing index entry at a new path (a moved/renamed file), keeping its parsed data. */
  updateReplayFile(id: number, newPath: string, fileMtime: number): void {
    this.updateReplayFileStmt.run(newPath, fileMtime, id)
  }

  /** The paths of every indexed replay (including parse-error rows), in no particular order. */
  getAllPaths(): string[] {
    return this.db.prepare('SELECT path FROM replays WHERE is_remote = 0').pluck().all() as string[]
  }

  /** Number of replays currently in the index (including parse-error rows). */
  getTotalIndexed(): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM replays WHERE is_remote = 0')
      .get() as { count: number }
    return row.count
  }

  /** Number of replays currently bookmarked. */
  getBookmarkedCount(): number {
    const row = this.getBookmarkedCountStmt.get() as { count: number }
    return row.count
  }

  /**
   * Bookmarks or unbookmarks replays in one transaction. Returns the ids whose state actually
   * changed (ones already in the requested state, or that don't exist, are left out).
   */
  setBookmarked(replayIds: number[], bookmarked: boolean): number[] {
    return this.setBookmarkedTxn(replayIds, bookmarked)
  }

  /** The id of the replay file produced by a ShieldBattery game, if one has been indexed. */
  findReplayIdByGameId(gameId: string): number | undefined {
    const row = this.findReplayIdByGameIdStmt.get(gameId) as { id: number } | undefined
    return row?.id
  }

  /** The id of the indexed replay at `path`, if one has been indexed. */
  getIdByPath(path: string): number | undefined {
    const row = this.getIdByPathStmt.get(path) as { id: number } | undefined
    return row?.id
  }

  /** Lists the local playlists, ordered per their manual arrangement. */
  listPlaylists(): ReplayPlaylist[] {
    const rows = this.listPlaylistsStmt.all() as Array<
      Omit<ReplayPlaylist, 'count'> & { count: number | null }
    >
    return rows.map(row => ({ ...row, count: row.count ?? undefined }))
  }

  /** Creates a new, empty playlist, appended after the existing ones. Returns its new id. */
  createPlaylist(name: string): number {
    const maxPositionRow = this.getMaxPlaylistPositionStmt.get() as { maxPosition: number | null }
    const position = maxPositionRow.maxPosition != null ? maxPositionRow.maxPosition + 1 : 0
    const info = this.insertPlaylistStmt.run(name, position, Date.now())
    return Number(info.lastInsertRowid)
  }

  renamePlaylist(id: number, name: string): void {
    this.renamePlaylistStmt.run(name, id)
  }

  /** Deletes a playlist; its entries cascade. */
  deletePlaylist(id: number): void {
    this.deletePlaylistStmt.run(id)
    this.deleteUnusedRemoteReplaysStmt.run()
  }

  /**
   * Appends replays to a playlist's manual order. Replays already in the playlist are left alone.
   * Returns the ids that were actually added (i.e. weren't already in the playlist).
   */
  addToPlaylist(playlistId: number, replayIds: number[], fromPlaylistId?: number): number[] {
    return this.addToPlaylistTxn(playlistId, replayIds, fromPlaylistId)
  }

  /**
   * Appends ShieldBattery games to a playlist's manual order, whether or not their replays are on
   * this computer. Games already in the playlist keep their place. If `series` is given, all of the
   * games are put in that best-of series. Returns the ids of the replays that weren't in the
   * playlist yet.
   */
  addGamesToPlaylist(
    playlistId: number,
    games: ReadonlyArray<RemoteReplayGame>,
    series?: PlaylistSeriesInfo,
  ): number[] {
    return this.addGamesToPlaylistTxn(playlistId, games, series)
  }

  /** Stops hiding how a best-of series in a playlist went. */
  showSeriesResults(playlistId: number, seriesId: string): void {
    this.showSeriesResultsStmt.run(playlistId, seriesId)
  }

  /** Records which replay the server has for a game without a replay file. */
  setServerReplay(gameId: string, { id, hash }: ServerReplay): void {
    this.setServerReplayStmt.run(id, hash, gameId)
  }

  /** Removes replays from a playlist, closing the gap in the remaining manual order. */
  removeFromPlaylist(playlistId: number, replayIds: number[]): void {
    this.removeFromPlaylistTxn(playlistId, replayIds)
  }

  /** Moves a replay to `toIndex` (clamped) within a playlist's manual order. No-op if not present. */
  movePlaylistEntry(playlistId: number, replayId: number, toIndex: number): void {
    this.movePlaylistEntryTxn(playlistId, replayId, toIndex)
  }

  /** Lists the playlists containing a replay, ordered per their manual arrangement. */
  getPlaylistsForReplay(replayId: number): Array<{ id: number; name: string }> {
    return this.getPlaylistsForReplayStmt.all(replayId) as Array<{ id: number; name: string }>
  }

  /** Returns the ids of the playlists that have every one of the given replays in them. */
  getPlaylistsHoldingAll(replayIds: ReadonlyArray<number>): number[] {
    if (!replayIds.length) {
      return []
    }
    return (
      this.getPlaylistsHoldingAllStmt.all(JSON.stringify(replayIds)) as Array<{ id: number }>
    ).map(row => row.id)
  }

  /** Lists the playlists a user has shared, including ones that have since been deleted locally. */
  listPlaylistShares(userId: SbUserId): ReplayPlaylistShare[] {
    const rows = this.listPlaylistSharesStmt.all(userId) as Array<{
      sharedId: string
      syncedContent: string
      playlistId: number | null
      name: string | null
    }>
    return rows.map(({ sharedId, syncedContent, playlistId, name }) => ({
      sharedId,
      syncedContent,
      playlist: playlistId !== null ? this.getShareablePlaylist(playlistId, name!) : undefined,
    }))
  }

  private getShareablePlaylist(id: number, name: string): ReplayPlaylistShare['playlist'] {
    const games = (
      this.getPlaylistGamesStmt.all(id) as Array<{
        gameId: string
        seriesId: string | null
        seriesBestOf: number | null
        seriesPlayAll: number
        seriesNoSetLength: number
      }>
    ).map(row => ({
      gameId: row.gameId,
      series: toSeriesInfo({
        id: row.seriesId,
        bestOf: row.seriesBestOf,
        playAll: row.seriesPlayAll,
        noSetLength: row.seriesNoSetLength,
      }),
    }))
    return { id, name, gameIds: games.map(g => g.gameId), series: collectPlaylistSeries(games) }
  }

  /** Records that a user shared a playlist, with the content that was sent to the server. */
  addPlaylistShare(
    sharedId: string,
    playlistId: number,
    userId: SbUserId,
    syncedContent: string,
  ): void {
    this.insertPlaylistShareStmt.run(sharedId, playlistId, userId, syncedContent)
  }

  /** Records the content that was last sent to the server for a share. */
  setPlaylistShareSynced(sharedId: string, syncedContent: string): void {
    this.updatePlaylistShareStmt.run(syncedContent, sharedId)
  }

  /** Forgets a share, leaving its playlist alone. */
  removePlaylistShare(sharedId: string): void {
    this.deletePlaylistShareStmt.run(sharedId)
  }

  /**
   * Runs a filtered query, returning the page of matching entries selected by `filters.offset`/
   * `filters.limit` (offset defaults to 0, an omitted limit returns everything), ordered per
   * `filters.sort` (defaulting to newest-first). `total` is the count of matches across all pages.
   * All filters (including format/matchup) run in SQL; paging is pushed into SQL (`LIMIT`/`OFFSET`)
   * so a large library doesn't get fully materialized per query, and players are only loaded for
   * the rows in the requested page.
   */
  query(filters: ReplayLibraryFilters): ReplayLibraryQueryResult {
    const { sql, countSql, params } = buildReplaySqlQuery(filters)
    const offset = filters.offset ?? 0

    const total = (this.db.prepare(countSql).get(...params) as { count: number }).count
    const pageRows = this.db
      .prepare(`${sql} LIMIT ? OFFSET ?`)
      .all(...params, filters.limit ?? -1, offset) as DbReplayRow[]
    return {
      entries: this.toEntries(pageRows),
      total,
      hiddenEntries:
        filters.playlistId !== undefined
          ? this.toEntries(this.getHiddenEntriesStmt.all(filters.playlistId) as DbReplayRow[])
          : undefined,
    }
  }

  private toEntries(rows: ReadonlyArray<DbReplayRow>): ReplayLibraryEntry[] {
    const playersByReplay = this.getPlayersForReplayIds(rows.map(r => r.id))
    return rows.map(r => rowToEntry(r, playersByReplay.get(r.id) ?? []))
  }

  close(): void {
    if (this.db.open) {
      this.db.close()
    }
  }

  private getPlayersForReplayIds(ids: number[]): Map<number, DbPlayerRow[]> {
    const result = new Map<number, DbPlayerRow[]>()
    if (ids.length === 0) {
      return result
    }

    for (let i = 0; i < ids.length; i += MAX_IN_PARAMS) {
      const chunk = ids.slice(i, i + MAX_IN_PARAMS)
      const placeholders = chunk.map(() => '?').join(', ')
      const rows = this.db
        .prepare(
          `SELECT replay_id, slot, team, name, race, is_computer, sb_user_id
           FROM replay_players
           WHERE replay_id IN (${placeholders})
           ORDER BY replay_id, slot`,
        )
        .all(...chunk) as DbPlayerRow[]
      for (const row of rows) {
        const list = result.get(row.replay_id)
        if (list) {
          list.push(row)
        } else {
          result.set(row.replay_id, [row])
        }
      }
    }

    return result
  }
}

/** Returns the series a playlist entry is in, from its columns, or `undefined` if it's in none. */
function toSeriesInfo({
  id,
  bestOf,
  playAll,
  noSetLength,
  hidden,
}: {
  id: string | null | undefined
  bestOf: number | null | undefined
  playAll?: number
  noSetLength?: number
  hidden?: number
}): PlaylistSeriesInfo | undefined {
  return id && bestOf
    ? {
        id,
        ...toSeriesFormat({
          bestOf,
          ...(playAll ? { playAll: true } : {}),
          ...(noSetLength ? { noSetLength: true } : {}),
        }),
        isHidden: hidden ? true : undefined,
      }
    : undefined
}

function rowToEntry(row: DbReplayRow, playerRows: DbPlayerRow[]): ReplayLibraryEntry {
  const players = playerRows.map<ReplayLibraryPlayer>(p => ({
    slot: p.slot ?? 0,
    team: p.team ?? 0,
    name: p.name ?? '',
    race: (p.race ?? 'r') as RaceChar,
    isComputer: p.is_computer !== 0,
    sbUserId: p.sb_user_id != null ? makeSbUserId(p.sb_user_id) : undefined,
  }))

  return {
    id: row.id,
    path: row.path,
    fileName: path.basename(row.path),
    fileSize: row.file_size ?? 0,
    gameTime: row.game_time ?? 0,
    mapName: row.map_name ?? '',
    gameType: row.game_type ?? 0,
    durationFrames: row.duration_frames ?? 0,
    sbGameId: row.sb_game_id ?? undefined,
    parseError: row.parse_error !== 0,
    players,
    bookmarkedAt: row.bookmarked_at ?? undefined,
    isRemote: row.is_remote !== 0,
    series: toSeriesInfo({
      id: row.series_id,
      bestOf: row.series_best_of,
      playAll: row.series_play_all,
      noSetLength: row.series_no_set_length,
      hidden: row.series_hidden,
    }),
    serverReplay:
      row.server_replay_id !== null && row.server_replay_hash !== null
        ? { id: row.server_replay_id, hash: row.server_replay_hash }
        : undefined,
  }
}
