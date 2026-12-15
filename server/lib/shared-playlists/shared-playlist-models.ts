import { BestOf, GameSeriesJson, toSeriesFormat } from '../../../common/games/best-of'
import { GameSourceFilter } from '../../../common/games/game-filters'
import { LeagueId } from '../../../common/leagues/leagues'
import { SERIES_LINK_HASH } from '../../../common/shared-playlists'
import { SbUserId } from '../../../common/users/sb-user-id'
import db, { DbClient } from '../db'
import { escapeSearchString } from '../db/escape-search-string'
import { sql, sqlConcat, SqlTemplate } from '../db/sql'
import transact from '../db/transaction'
import { Dbify } from '../db/types'
import { getGameSourceWhereClause } from '../games/game-models'

export interface SharedPlaylist {
  id: string
  name: string
  /** The user that shared the playlist, or `undefined` if it's a league's. */
  createdBy?: SbUserId
  /** The league whose games the playlist holds, or `undefined` if it's a user's. */
  leagueId?: LeagueId
  createdAt: Date
  updatedAt: Date
  isPublic: boolean
  hideResults: boolean
  hasSeries: boolean
  /**
   * Markdown to show with the games embedded in it, if the creator wrote any. Only retrieved by
   * `findSharedPlaylist`, since it can be long.
   */
  page?: string
}

type DbSharedPlaylist = Dbify<SharedPlaylist>

function fromDbSharedPlaylist(row: DbSharedPlaylist): SharedPlaylist {
  return {
    id: row.id,
    name: row.name,
    createdBy: row.created_by ?? undefined,
    leagueId: row.league_id ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isPublic: row.is_public,
    hideResults: row.hide_results,
    hasSeries: row.has_series,
    page: row.page ?? undefined,
  }
}

/**
 * Returns the columns of a `SharedPlaylist`. Expects `shared_replay_playlists` to be aliased as `p`,
 * and left joined with `leagues` as `l`, so that a league's playlist follows the league's name.
 */
function playlistColumns(): SqlTemplate {
  return sql`
    p.id, COALESCE(l.name, p.name) AS name, p.created_by, p.league_id, p.created_at, p.updated_at,
    p.is_public, p.hide_results, p.has_series
  `
}

/** Creates a shared playlist holding `gameIds` (which must be unique) in the given order. */
export async function createSharedPlaylist({
  name,
  createdBy,
  gameIds,
  series,
  isPublic,
  hideResults,
  hasSeries,
}: {
  name: string
  createdBy: SbUserId
  gameIds: ReadonlyArray<string>
  /** The series that games are in, which must all be in `gameIds`. */
  series: ReadonlyArray<GameSeriesJson>
  isPublic: boolean
  hideResults: boolean
  hasSeries: boolean
}): Promise<SharedPlaylist> {
  return await transact(async client => {
    const result = await client.query<DbSharedPlaylist>(sql`
      INSERT INTO shared_replay_playlists (name, created_by, is_public, hide_results, has_series)
      VALUES (${name}, ${createdBy}, ${isPublic}, ${hideResults}, ${hasSeries})
      RETURNING *
    `)
    const playlist = fromDbSharedPlaylist(result.rows[0])

    await putPlaylistGames(client, playlist.id, gameIds, series)
    return playlist
  })
}

/**
 * Adds games to a playlist, or moves the ones that are in it already. All of them are only in the
 * given series afterwards.
 */
async function putPlaylistGames(
  client: DbClient,
  playlistId: string,
  gameIds: ReadonlyArray<string>,
  series: ReadonlyArray<GameSeriesJson>,
): Promise<void> {
  // A game that's listed in several series ends up in the last one.
  const seriesByGameId = new Map(series.flatMap(s => s.gameIds.map(id => [id, s] as const)))
  const gameSeries = gameIds.map(id => seriesByGameId.get(id))
  await client.query(sql`
    INSERT INTO shared_replay_playlist_games
      (playlist_id, game_id, position, series_id, series_best_of, series_play_all,
        series_no_set_length)
    SELECT ${playlistId}, g.game_id, g.position, g.series_id, g.series_best_of, g.series_play_all,
      g.series_no_set_length
    FROM unnest(
      ${gameIds}::uuid[],
      ${gameSeries.map(s => s?.id ?? null)}::uuid[],
      ${gameSeries.map(s => s?.bestOf ?? null)}::smallint[],
      ${gameSeries.map(s => !!s?.playAll)}::boolean[],
      ${gameSeries.map(s => !!s?.noSetLength)}::boolean[]
    ) WITH ORDINALITY AS g (
      game_id, series_id, series_best_of, series_play_all, series_no_set_length, position
    )
    ON CONFLICT (playlist_id, game_id) DO UPDATE
    SET position = EXCLUDED.position, series_id = EXCLUDED.series_id,
      series_best_of = EXCLUDED.series_best_of, series_play_all = EXCLUDED.series_play_all,
      series_no_set_length = EXCLUDED.series_no_set_length
  `)
}

/**
 * Replaces the name, games and series of a shared playlist if `createdBy` created it, returning whether it
 * was updated. `gameIds` must be unique.
 */
export async function updateSharedPlaylist({
  id,
  name,
  createdBy,
  gameIds,
  series,
}: {
  id: string
  name: string
  createdBy: SbUserId
  gameIds: ReadonlyArray<string>
  /** The series that games are in, which must all be in `gameIds`. */
  series: ReadonlyArray<GameSeriesJson>
}): Promise<boolean> {
  return await transact(async client => {
    // This also locks the playlist's row, so concurrent updates replace its games one at a time.
    const result = await client.query(sql`
      UPDATE shared_replay_playlists
      SET name = ${name}, updated_at = now()
      WHERE id = ${id} AND created_by = ${createdBy}
    `)
    if (!result.rowCount) {
      return false
    }

    // Games that stay in the playlist keep their rows, and with them the lengths of their series.
    await client.query(sql`
      DELETE FROM shared_replay_playlist_games
      WHERE playlist_id = ${id} AND NOT (game_id = ANY(${gameIds}::uuid[]))
    `)
    await putPlaylistGames(client, id, gameIds, series)
    return true
  })
}

export async function findSharedPlaylist(
  id: string,
  withClient?: DbClient,
): Promise<SharedPlaylist | undefined> {
  const { client, done } = await db(withClient)
  try {
    const result = await client.query<DbSharedPlaylist>(sql`
      SELECT ${playlistColumns()}, p.page
      FROM shared_replay_playlists p
      LEFT JOIN leagues l ON l.id = p.league_id
      WHERE p.id = ${id}
    `)
    return result.rows.length ? fromDbSharedPlaylist(result.rows[0]) : undefined
  } finally {
    done()
  }
}

/**
 * Returns the public playlists, most recently updated first. Only replays that anyone can watch are
 * counted and matched against the filters, and playlists without any of those are left out.
 */
export async function getPublicPlaylists(
  {
    limit,
    offset,
    name,
    playerNames = [],
    leagueId,
  }: {
    limit: number
    offset: number
    /** Only returns playlists whose name contains this. */
    name?: string
    /**
     * Only returns playlists with a game that, for each of these, had a player whose name contains
     * it.
     */
    playerNames?: ReadonlyArray<string>
    /** Only returns playlists with a game in this league. */
    leagueId?: LeagueId
  },
  withClient?: DbClient,
): Promise<
  Array<
    SharedPlaylist & {
      replayCount: number
      /** Whether the playlist has, or its page embeds, best-of series in between other games. */
      embedsSeries: boolean
    }
  >
> {
  const { client, done } = await db(withClient)
  try {
    const gameClauses = [sql`TRUE`]
    if (playerNames.length) {
      const matchingUsers = await client.query<{ index: number; ids: SbUserId[] }>(sql`
        SELECT n.index::int AS index, array_agg(u.id) AS ids
        FROM unnest(${playerNames.map(n => `%${escapeSearchString(n)}%`)}::text[])
          WITH ORDINALITY AS n (pattern, index)
        JOIN users u ON u.name ILIKE n.pattern
        GROUP BY n.index
      `)
      if (matchingUsers.rows.length < playerNames.length) {
        return []
      }
      for (const { ids } of matchingUsers.rows) {
        gameClauses.push(sql`EXISTS (
          SELECT 1 FROM games_users gu WHERE gu.game_id = g.id AND gu.user_id = ANY(${ids})
        )`)
      }
    }
    if (leagueId) {
      gameClauses.push(sql`EXISTS (
        SELECT 1 FROM league_user_changes luc
        WHERE luc.league_id = ${leagueId} AND luc.game_id = g.id
      )`)
    }

    const playlistClauses = [sql`p.is_public`, sql`c.matching_count > 0`]
    if (name) {
      playlistClauses.push(
        sql`COALESCE(l.name, p.name) ILIKE ${'%' + escapeSearchString(name) + '%'}`,
      )
    }

    const result = await client.query<
      DbSharedPlaylist & { replay_count: number; embeds_series: boolean; last_updated_at: Date }
    >(sql`
      SELECT ${playlistColumns()}, c.replay_count,
        COALESCE(strpos(p.page, ${SERIES_LINK_HASH}) > 0, FALSE) OR EXISTS (
          SELECT 1 FROM shared_replay_playlist_games pg
          WHERE pg.playlist_id = p.id AND pg.series_id IS NOT NULL
        ) AS embeds_series,
        -- A league's playlist changes whenever a game is played in the league.
        CASE WHEN p.league_id IS NULL THEN p.updated_at
          ELSE GREATEST(p.updated_at, c.last_start_time) END AS last_updated_at
      FROM shared_replay_playlists p
      LEFT JOIN leagues l ON l.id = p.league_id
      CROSS JOIN LATERAL (
        SELECT COUNT(*)::int AS replay_count,
          COUNT(*) FILTER (WHERE ${sqlConcat(' AND ', gameClauses)}) AS matching_count,
          MAX(g.start_time) AS last_start_time
        FROM (
          SELECT pg.game_id FROM shared_replay_playlist_games pg WHERE pg.playlist_id = p.id
          UNION
          SELECT luc.game_id FROM league_user_changes luc WHERE luc.league_id = p.league_id
        ) pg
        JOIN games g ON g.id = pg.game_id
        WHERE ${getGameSourceWhereClause(GameSourceFilter.All)}
          AND EXISTS (
            SELECT 1 FROM games_users gu
            WHERE gu.game_id = g.id AND gu.replay_file_id IS NOT NULL
          )
      ) c
      WHERE ${sqlConcat(' AND ', playlistClauses)}
      ORDER BY last_updated_at DESC, p.id
      LIMIT ${limit}
      OFFSET ${offset}
    `)
    return result.rows.map(row => ({
      ...fromDbSharedPlaylist(row),
      updatedAt: row.last_updated_at,
      replayCount: row.replay_count,
      embedsSeries: row.embeds_series,
    }))
  } finally {
    done()
  }
}

/**
 * Changes the given settings of a shared playlist if `createdBy` created it, returning whether the
 * playlist was found. At least one setting must be given.
 */
export async function changeSharedPlaylistSettings(
  {
    id,
    createdBy,
    isPublic,
    hideResults,
    hasSeries,
    page,
  }: {
    id: string
    createdBy: SbUserId
    isPublic?: boolean
    hideResults?: boolean
    hasSeries?: boolean
    /** An empty string removes the page. */
    page?: string
  },
  withClient?: DbClient,
): Promise<boolean> {
  const updates: SqlTemplate[] = []
  if (isPublic !== undefined) {
    updates.push(sql`is_public = ${isPublic}`)
  }
  if (hideResults !== undefined) {
    updates.push(sql`hide_results = ${hideResults}`)
  }
  if (hasSeries !== undefined) {
    updates.push(sql`has_series = ${hasSeries}`)
  }
  if (page !== undefined) {
    updates.push(sql`page = ${page || null}`)
  }

  const { client, done } = await db(withClient)
  try {
    const result = await client.query(sql`
      UPDATE shared_replay_playlists
      SET ${sqlConcat(', ', updates)}
      WHERE id = ${id} AND created_by = ${createdBy}
    `)
    return (result.rowCount ?? 0) > 0
  } finally {
    done()
  }
}

/**
 * Returns the lengths that were chosen for series in a shared playlist, by the id of the series'
 * first game.
 */
export async function getSeriesLengths(
  playlistId: string,
  withClient?: DbClient,
): Promise<Array<[gameId: string, bestOf: BestOf]>> {
  const { client, done } = await db(withClient)
  try {
    const result = await client.query<{ game_id: string; best_of: BestOf }>(sql`
      SELECT game_id, best_of
      FROM shared_replay_playlist_games
      WHERE playlist_id = ${playlistId} AND best_of IS NOT NULL
      ORDER BY position
    `)
    return result.rows.map(row => [row.game_id, row.best_of])
  } finally {
    done()
  }
}

/** Returns the series that games were added to a playlist as, with their games in order. */
export async function getAddedSeries(
  playlistId: string,
  withClient?: DbClient,
): Promise<GameSeriesJson[]> {
  const { client, done } = await db(withClient)
  try {
    const result = await client.query<{
      id: string
      best_of: number
      play_all: boolean
      no_set_length: boolean
      game_ids: string[]
    }>(sql`
      SELECT series_id AS id, MAX(series_best_of) AS best_of, bool_or(series_play_all) AS play_all,
        bool_or(series_no_set_length) AS no_set_length,
        array_agg(game_id ORDER BY position) AS game_ids
      FROM shared_replay_playlist_games
      WHERE playlist_id = ${playlistId} AND series_id IS NOT NULL
      GROUP BY series_id
      ORDER BY MIN(position)
    `)
    return result.rows.map(row => ({
      id: row.id,
      ...toSeriesFormat({
        bestOf: row.best_of,
        ...(row.play_all ? { playAll: true } : {}),
        ...(row.no_set_length ? { noSetLength: true } : {}),
      }),
      gameIds: row.game_ids,
    }))
  } finally {
    done()
  }
}

/**
 * Sets the length of the series that starts with a game of a shared playlist, if `createdBy`
 * created the playlist. Returns whether the game was found in it.
 */
export async function setSeriesLength(
  {
    playlistId,
    createdBy,
    gameId,
    bestOf,
  }: {
    playlistId: string
    createdBy: SbUserId
    gameId: string
    /** `null` if it should be worked out from the series' games. */
    bestOf: BestOf | null
  },
  withClient?: DbClient,
): Promise<boolean> {
  const { client, done } = await db(withClient)
  try {
    const result = await client.query(sql`
      UPDATE shared_replay_playlist_games pg
      SET best_of = ${bestOf}
      FROM shared_replay_playlists p
      WHERE p.id = pg.playlist_id AND p.id = ${playlistId} AND p.created_by = ${createdBy}
        AND pg.game_id = ${gameId}
    `)
    return (result.rowCount ?? 0) > 0
  } finally {
    done()
  }
}

/** Returns the playlist that holds a league's games, if it's published. */
export async function findLeaguePlaylist(
  leagueId: LeagueId,
  withClient?: DbClient,
): Promise<SharedPlaylist | undefined> {
  const { client, done } = await db(withClient)
  try {
    const result = await client.query<DbSharedPlaylist>(sql`
      SELECT ${playlistColumns()}
      FROM shared_replay_playlists p
      JOIN leagues l ON l.id = p.league_id
      WHERE p.league_id = ${leagueId}
    `)
    return result.rows.length ? fromDbSharedPlaylist(result.rows[0]) : undefined
  } finally {
    done()
  }
}

/**
 * Makes the playlist that holds all of a league's games, including the ones that are still to be
 * played, with their results hidden. It isn't listed with the public playlists until
 * `setLeaguePlaylistPublic` says so. Does nothing if there already is one or the league doesn't
 * exist.
 */
export async function ensureLeaguePlaylist(
  leagueId: LeagueId,
  withClient?: DbClient,
): Promise<void> {
  const { client, done } = await db(withClient)
  try {
    await client.query(sql`
      INSERT INTO shared_replay_playlists (name, league_id, is_public, hide_results)
      SELECT name, id, FALSE, TRUE FROM leagues WHERE id = ${leagueId}
      ON CONFLICT DO NOTHING
    `)
  } finally {
    done()
  }
}

/**
 * Changes whether the playlist with a league's games is listed with the public playlists, making
 * the playlist first if there isn't one. Does nothing if the league doesn't exist.
 */
export async function setLeaguePlaylistPublic(
  leagueId: LeagueId,
  isPublic: boolean,
  withClient?: DbClient,
): Promise<void> {
  const { client, done } = await db(withClient)
  try {
    await client.query(sql`
      INSERT INTO shared_replay_playlists (name, league_id, is_public, hide_results)
      SELECT name, id, ${isPublic}, TRUE FROM leagues WHERE id = ${leagueId}
      ON CONFLICT (league_id) DO UPDATE SET is_public = EXCLUDED.is_public
    `)
  } finally {
    done()
  }
}

/** Returns the ids of the games in a shared playlist, in the playlist's order. */
export async function getSharedPlaylistGameIds(
  id: string,
  withClient?: DbClient,
): Promise<string[]> {
  const { client, done } = await db(withClient)
  try {
    const result = await client.query<{ game_id: string }>(sql`
      SELECT game_id
      FROM shared_replay_playlist_games
      WHERE playlist_id = ${id}
      ORDER BY position
    `)
    return result.rows.map(r => r.game_id)
  } finally {
    done()
  }
}

/** Deletes a shared playlist if `createdBy` created it, returning whether it was deleted. */
export async function deleteSharedPlaylist(
  { id, createdBy }: { id: string; createdBy: SbUserId },
  withClient?: DbClient,
): Promise<boolean> {
  const { client, done } = await db(withClient)
  try {
    const result = await client.query(sql`
      DELETE FROM shared_replay_playlists
      WHERE id = ${id} AND created_by = ${createdBy}
    `)
    return (result.rowCount ?? 0) > 0
  } finally {
    done()
  }
}

/**
 * Deletes every shared playlist that was created by a deleted account, returning how many there
 * were. An account whose deletion is still pending is not deleted.
 */
export async function deleteSharedPlaylistsOfDeletedAccounts(
  withClient?: DbClient,
): Promise<number> {
  const { client, done } = await db(withClient)
  try {
    const result = await client.query(sql`
      DELETE FROM shared_replay_playlists p
      USING account_deletions ad
      WHERE ad.user_id = p.created_by AND ad.finalized_at IS NOT NULL
    `)
    return result.rowCount ?? 0
  } finally {
    done()
  }
}

/** Returns the shared playlists a user bookmarked, in the order they were bookmarked. */
export async function getBookmarkedPlaylists(
  userId: SbUserId,
  withClient?: DbClient,
): Promise<SharedPlaylist[]> {
  const { client, done } = await db(withClient)
  try {
    const result = await client.query<DbSharedPlaylist>(sql`
      SELECT ${playlistColumns()}
      FROM shared_replay_playlist_bookmarks b
      JOIN shared_replay_playlists p ON p.id = b.playlist_id
      LEFT JOIN leagues l ON l.id = p.league_id
      WHERE b.user_id = ${userId}
      ORDER BY b.created_at, p.id
    `)
    return result.rows.map(row => fromDbSharedPlaylist(row))
  } finally {
    done()
  }
}

export async function countBookmarkedPlaylists(
  userId: SbUserId,
  withClient?: DbClient,
): Promise<number> {
  const { client, done } = await db(withClient)
  try {
    const result = await client.query<{ count: number }>(sql`
      SELECT COUNT(*)::int AS count FROM shared_replay_playlist_bookmarks
      WHERE user_id = ${userId}
    `)
    return result.rows[0].count
  } finally {
    done()
  }
}

/** Bookmarks a shared playlist. Does nothing if it's already bookmarked or doesn't exist. */
export async function addPlaylistBookmark(
  { userId, playlistId }: { userId: SbUserId; playlistId: string },
  withClient?: DbClient,
): Promise<void> {
  const { client, done } = await db(withClient)
  try {
    await client.query(sql`
      INSERT INTO shared_replay_playlist_bookmarks (user_id, playlist_id)
      SELECT ${userId}, id FROM shared_replay_playlists WHERE id = ${playlistId}
      ON CONFLICT DO NOTHING
    `)
  } finally {
    done()
  }
}

export async function removePlaylistBookmark(
  { userId, playlistId }: { userId: SbUserId; playlistId: string },
  withClient?: DbClient,
): Promise<void> {
  const { client, done } = await db(withClient)
  try {
    await client.query(sql`
      DELETE FROM shared_replay_playlist_bookmarks
      WHERE user_id = ${userId} AND playlist_id = ${playlistId}
    `)
  } finally {
    done()
  }
}
