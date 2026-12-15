import { SbUserId } from '../users/sb-user-id'
import { isBestOfAddedResult, LobbyBestOfJson } from './lobby-best-of'

/**
 * A best-of series a lobby played, as it was saved so that it outlives the lobby: what the lobby
 * showed about it, without what only the in-game overlay shows (display names and the caster
 * overlay).
 */
export interface SavedLobbySeriesJson extends Pick<
  LobbyBestOfJson,
  'title' | 'length' | 'playAll' | 'sides' | 'sideNames' | 'games' | 'outcome'
> {
  /** Unique among all saved series, unlike the ids a lobby gives its own series. */
  id: string
  /** The lobby's host when the series started, or `undefined` once their account is gone. */
  hostId?: SbUserId
  /** When the series was first saved, which is when its first game launched, in Unix ms. */
  startedAt: number
}

/** A best-of series as it's saved, before the time it was first saved is known. */
export type SavedLobbySeriesChange = Omit<SavedLobbySeriesJson, 'startedAt'>

/** Returns what's saved of a lobby's best-of series, under the id it's saved as. */
export function toSavedLobbySeries(
  id: string,
  hostId: SbUserId | undefined,
  { title, length, playAll, sides, sideNames, games, outcome }: LobbyBestOfJson,
): SavedLobbySeriesChange {
  return {
    id,
    ...(hostId !== undefined ? { hostId } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(length !== undefined ? { length } : {}),
    ...(playAll ? { playAll } : {}),
    sides,
    ...(sideNames ? { sideNames } : {}),
    games,
    ...(outcome ? { outcome } : {}),
  }
}

/** Returns the ids of the games that were launched as part of a series, in the order they were. */
export function getSavedSeriesGameIds(series: Pick<SavedLobbySeriesJson, 'games'>): string[] {
  return series.games.flatMap(game => (isBestOfAddedResult(game) ? [] : [game.gameId]))
}
