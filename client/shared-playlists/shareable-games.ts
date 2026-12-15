import { collectPlaylistSeries, GameSeriesJson } from '../../common/games/best-of'
import { ReplayLibraryEntry } from '../../common/replays-library'
import {
  MAX_SHARED_PLAYLIST_GAMES,
  UpdateSharedPlaylistRequest,
} from '../../common/shared-playlists'

/**
 * Returns the ids of the ShieldBattery games in a list of local replays, without duplicates and in
 * the list's order. Replays of games played elsewhere have no copy on the server, so they can't be
 * shared.
 */
export function getShareableGameIds(entries: ReadonlyArray<ReplayLibraryEntry>): string[] {
  return dedupeGameIds(
    entries.flatMap(({ sbGameId, parseError }) => (sbGameId && !parseError ? [sbGameId] : [])),
  )
}

/** Returns the best-of series that the ShieldBattery games in a local playlist were put in. */
export function getShareableSeries(entries: ReadonlyArray<ReplayLibraryEntry>): GameSeriesJson[] {
  return collectPlaylistSeries(
    entries.flatMap(({ sbGameId, parseError, series }) =>
      sbGameId && !parseError ? [{ gameId: sbGameId, series }] : [],
    ),
  )
}

function dedupeGameIds(gameIds: ReadonlyArray<string>): string[] {
  return Array.from(new Set(gameIds.map(id => id.toLowerCase())))
}

/**
 * Returns what the server should hold for a local playlist: its name and its games, without
 * duplicates and limited to the first `MAX_SHARED_PLAYLIST_GAMES`, and the series they're in.
 */
export function toSharedContent(
  name: string,
  gameIds: ReadonlyArray<string>,
  series: ReadonlyArray<GameSeriesJson>,
): UpdateSharedPlaylistRequest {
  const sharedIds = dedupeGameIds(gameIds).slice(0, MAX_SHARED_PLAYLIST_GAMES)
  const sharedSeries = series
    .map(s => ({ ...s, gameIds: dedupeGameIds(s.gameIds).filter(id => sharedIds.includes(id)) }))
    .filter(s => s.gameIds.length)
  return { name, gameIds: sharedIds, series: sharedSeries }
}

/** Returns a string that is equal for equal contents, to tell whether a share is up to date. */
export function toSharedContentKey({
  name,
  gameIds,
  series = [],
}: UpdateSharedPlaylistRequest): string {
  // A series that's played as best-of has the key it had before series could be played otherwise.
  const toKey = (s: GameSeriesJson) =>
    s.playAll || s.noSetLength
      ? [s.id, s.bestOf, s.gameIds, !!s.playAll, !!s.noSetLength]
      : [s.id, s.bestOf, s.gameIds]
  return JSON.stringify(series.length ? [name, gameIds, series.map(toKey)] : [name, gameIds])
}
