import {
  getSavedSeriesGameIds,
  SavedLobbySeriesChange,
  SavedLobbySeriesJson,
} from '../../../common/lobbies/saved-lobby-series'
import { SbUserId } from '../../../common/users/sb-user-id'
import db, { DbClient } from '../db'
import { sql } from '../db/sql'
import transact from '../db/transaction'

interface DbSavedLobbySeries {
  id: string
  host_id: SbUserId | null
  title: string | null
  length: number | null
  play_all: boolean
  sides: SavedLobbySeriesJson['sides']
  side_names: NonNullable<SavedLobbySeriesJson['sideNames']> | null
  games: SavedLobbySeriesJson['games']
  outcome: NonNullable<SavedLobbySeriesJson['outcome']> | null
  started_at: Date
}

function convertFromDb(row: DbSavedLobbySeries): SavedLobbySeriesJson {
  return {
    id: row.id,
    ...(row.host_id !== null ? { hostId: row.host_id } : {}),
    ...(row.title !== null ? { title: row.title } : {}),
    ...(row.length !== null ? { length: row.length } : {}),
    ...(row.play_all ? { playAll: true } : {}),
    sides: row.sides,
    ...(row.side_names ? { sideNames: row.side_names } : {}),
    games: row.games,
    ...(row.outcome ? { outcome: row.outcome } : {}),
    startedAt: Number(row.started_at),
  }
}

/**
 * Saves a lobby's best-of series as it is now, replacing what was saved of it before. Its games are
 * linked to it, so it can be found from any of them.
 */
export async function saveLobbySeries(series: SavedLobbySeriesChange): Promise<void> {
  const { id, hostId, title, length, playAll, sides, sideNames, games, outcome } = series
  await transact(async client => {
    await client.query(sql`
      INSERT INTO lobby_series
        (id, host_id, title, length, play_all, sides, side_names, games, outcome)
      VALUES (
        ${id}, ${hostId ?? null}, ${title ?? null}, ${length ?? null}, ${!!playAll},
        ${JSON.stringify(sides)}, ${sideNames ? JSON.stringify(sideNames) : null},
        ${JSON.stringify(games)}, ${outcome ? JSON.stringify(outcome) : null}
      )
      ON CONFLICT (id) DO UPDATE SET
        title = EXCLUDED.title,
        length = EXCLUDED.length,
        play_all = EXCLUDED.play_all,
        sides = EXCLUDED.sides,
        side_names = EXCLUDED.side_names,
        games = EXCLUDED.games,
        outcome = EXCLUDED.outcome,
        updated_at = now()
    `)
    await client.query(sql`
      INSERT INTO lobby_series_games (game_id, series_id)
      SELECT game_id, ${id} FROM unnest(${getSavedSeriesGameIds(series)}::uuid[]) AS g (game_id)
      ON CONFLICT (game_id) DO NOTHING
    `)
  })
}

/** Returns the saved series that any of the given games were launched as part of. */
export async function getSavedSeriesOfGames(
  gameIds: ReadonlyArray<string>,
  withClient?: DbClient,
): Promise<SavedLobbySeriesJson[]> {
  if (!gameIds.length) {
    return []
  }

  const { client, done } = await db(withClient)
  try {
    const result = await client.query<DbSavedLobbySeries>(sql`
      SELECT s.id, s.host_id, s.title, s.length, s.play_all, s.sides, s.side_names, s.games,
        s.outcome, s.started_at
      FROM lobby_series s
      WHERE s.id IN (
        SELECT series_id FROM lobby_series_games WHERE game_id = ANY(${gameIds}::uuid[])
      )
      ORDER BY s.started_at
    `)
    return result.rows.map(convertFromDb)
  } finally {
    done()
  }
}
