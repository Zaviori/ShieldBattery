import { SharedPlaylistReportResolution } from '../../../common/shared-playlists'
import { SbUserId } from '../../../common/users/sb-user-id'
import db, { DbClient } from '../db'
import { sql } from '../db/sql'
import transact from '../db/transaction'
import { Dbify } from '../db/types'

export interface SharedPlaylistReport {
  id: string
  /** The reported playlist, or `undefined` if it doesn't exist anymore. */
  playlistId?: string
  /** What the playlist is called now, or `undefined` if it doesn't exist anymore. */
  currentName?: string
  /** What the playlist was called when it was reported. */
  reportedName: string
  /** The user that created the playlist. */
  reportedUserId: SbUserId
  reporterId: SbUserId
  details?: string
  createdAt: Date
}

type DbSharedPlaylistReport = Dbify<SharedPlaylistReport>

/**
 * Stores a report of a playlist's current name. Returns whether it was stored, which it isn't if
 * the reporter already has an unresolved report of the playlist or the playlist doesn't exist.
 */
export async function createSharedPlaylistReport(
  {
    playlistId,
    reporterId,
    details,
  }: { playlistId: string; reporterId: SbUserId; details?: string },
  withClient?: DbClient,
): Promise<boolean> {
  const { client, done } = await db(withClient)
  try {
    const result = await client.query(sql`
      INSERT INTO shared_replay_playlist_reports
        (playlist_id, reported_name, reported_user_id, reporter_id, details)
      SELECT id, name, created_by, ${reporterId}, ${details}
      FROM shared_replay_playlists
      WHERE id = ${playlistId}
      ON CONFLICT DO NOTHING
      RETURNING id
    `)
    return result.rows.length > 0
  } finally {
    done()
  }
}

/** Returns the unresolved reports of playlist names, newest first. */
export async function listUnresolvedSharedPlaylistReports(
  { limit }: { limit: number },
  withClient?: DbClient,
): Promise<SharedPlaylistReport[]> {
  const { client, done } = await db(withClient)
  try {
    const result = await client.query<DbSharedPlaylistReport>(sql`
      SELECT r.id, r.playlist_id, p.name AS current_name, r.reported_name, r.reported_user_id,
        r.reporter_id, r.details, r.created_at
      FROM shared_replay_playlist_reports r
      LEFT JOIN shared_replay_playlists p ON p.id = r.playlist_id
      WHERE r.resolved_at IS NULL
      ORDER BY r.created_at DESC
      LIMIT ${limit}
    `)
    return result.rows.map(row => ({
      id: row.id,
      playlistId: row.playlist_id ?? undefined,
      currentName: row.current_name ?? undefined,
      reportedName: row.reported_name,
      reportedUserId: row.reported_user_id,
      reporterId: row.reporter_id,
      details: row.details ?? undefined,
      createdAt: row.created_at,
    }))
  } finally {
    done()
  }
}

/**
 * Returns the creation times of unresolved reports created at or after `since`, newest first.
 */
export async function listRecentUnresolvedSharedPlaylistReportTimes(
  { since, limit }: { since: Date; limit: number },
  withClient?: DbClient,
): Promise<Date[]> {
  const { client, done } = await db(withClient)
  try {
    const result = await client.query<{ created_at: Date }>(sql`
      SELECT created_at
      FROM shared_replay_playlist_reports
      WHERE resolved_at IS NULL AND created_at >= ${since}
      ORDER BY created_at DESC
      LIMIT ${limit}
    `)
    return result.rows.map(row => row.created_at)
  } finally {
    done()
  }
}

/**
 * Resolves a report, returning whether there was an unresolved one to resolve. Removing the playlist
 * also resolves every other report of it, since nothing is left to decide about those.
 */
export async function resolveSharedPlaylistReport({
  reportId,
  resolverId,
  resolution,
}: {
  reportId: string
  resolverId: SbUserId
  resolution: SharedPlaylistReportResolution
}): Promise<boolean> {
  return await transact(async client => {
    const result = await client.query<{ playlist_id: string | null }>(sql`
      UPDATE shared_replay_playlist_reports
      SET resolved_at = now(), resolver_id = ${resolverId}, resolution = ${resolution}
      WHERE id = ${reportId} AND resolved_at IS NULL
      RETURNING playlist_id
    `)
    if (!result.rows.length) {
      return false
    }

    const playlistId = result.rows[0].playlist_id
    if (resolution === SharedPlaylistReportResolution.Removed && playlistId) {
      await client.query(sql`
        UPDATE shared_replay_playlist_reports
        SET resolved_at = now(), resolver_id = ${resolverId}, resolution = ${resolution}
        WHERE playlist_id = ${playlistId} AND resolved_at IS NULL
      `)
      await client.query(sql`
        DELETE FROM shared_replay_playlists WHERE id = ${playlistId}
      `)
    }
    return true
  })
}
