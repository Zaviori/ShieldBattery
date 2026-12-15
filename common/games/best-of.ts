import { BEST_OF_MAX_LENGTH, LobbyBestOfSideNames } from '../lobbies/lobby-best-of'
import { SbUserId } from '../users/sb-user-id'

/** The lengths that can be chosen for the series of a playlist. */
export const ALL_BEST_OF = [1, 3, 5, 7, 9] as const
export type BestOf = (typeof ALL_BEST_OF)[number]

/** The longest a series that games were added to a playlist as can be. */
export const MAX_SERIES_LENGTH = BEST_OF_MAX_LENGTH

/** How long a series is played. */
export interface SeriesFormat {
  /**
   * How many games the series is played over at most, from 1 to `MAX_SERIES_LENGTH`. For a series
   * with no set length, how many games were played in it.
   */
  bestOf: number
  /** Set when all of its games are played whatever the score, rather than until a side has won. */
  playAll?: true
  /** Set when the series had no set length, and went on until it was ended. */
  noSetLength?: true
}

/** Returns just the format of a series, without anything else it has. */
export function toSeriesFormat({ bestOf, playAll, noSetLength }: SeriesFormat): SeriesFormat {
  return { bestOf, ...(playAll ? { playAll } : {}), ...(noSetLength ? { noSetLength } : {}) }
}

/** A best-of series that games were played in. */
export interface GameSeriesJson extends SeriesFormat {
  id: string
  /** The games of the series, in the order they were played. */
  gameIds: string[]
  /** What the lobby that played it called it. Only for a series a lobby saved. */
  title?: string
  /**
   * The people playing for each side when the series was last saved, which can be more than played
   * any one of its games. Only for a series a lobby saved.
   */
  sides?: SbUserId[][]
  /** The sides' names, `null` for one without. Only for a series a lobby saved. */
  sideNames?: LobbyBestOfSideNames
}

/** A series that a playlist's games were put in, without the games. */
export interface PlaylistSeriesInfo extends SeriesFormat {
  id: string
  /** Whether the user doesn't want to know yet how the series went, including how long it was. */
  isHidden?: boolean
}

/** Returns the series that a playlist's games were put in, each with its games in their order. */
export function collectPlaylistSeries(
  games: ReadonlyArray<{ gameId: string; series?: PlaylistSeriesInfo }>,
): GameSeriesJson[] {
  const result = new Map<string, GameSeriesJson>()
  for (const { gameId, series } of games) {
    if (!series) {
      continue
    }
    const found = result.get(series.id)
    if (!found) {
      result.set(series.id, { id: series.id, ...toSeriesFormat(series), gameIds: [gameId] })
    } else if (!found.gameIds.includes(gameId)) {
      found.gameIds.push(gameId)
    }
  }
  return Array.from(result.values())
}

/** What has to be known about a game to keep the score of the series it's in. */
export interface BestOfGame {
  /** The human players of each side that had any. */
  sides: ReadonlyArray<ReadonlyArray<SbUserId>>
  /** The players that won, which is empty if no one did or the results aren't known. */
  winners: ReadonlyArray<SbUserId>
}

/** A side of a series and how many of its games the side won. */
export interface BestOfScore {
  players: ReadonlyArray<SbUserId>
  wins: number
}

/**
 * Returns the human players of each side of a game, given the ones in each of its teams. If the
 * game had a single team (e.g. melee), every player was their own side.
 */
export function toGameSides(teams: ReadonlyArray<ReadonlyArray<SbUserId>>): SbUserId[][] {
  return teams.length === 1
    ? teams[0].map(id => [id])
    : teams.filter(team => team.length).map(team => team.slice())
}

function getSideKey(side: ReadonlyArray<SbUserId>): string {
  return side.toSorted((a, b) => a - b).join(',')
}

/**
 * Returns a string that's the same for games that were played by the same sides, whichever order
 * the sides and their players are in.
 */
export function getMatchupKey(sides: BestOfGame['sides']): string {
  return sides.map(getSideKey).sort().join('|')
}

/** Returns the number of wins that decides a series. */
export function getWinsNeeded(bestOf: number): number {
  return Math.ceil(bestOf / 2)
}

/** Returns the side that won a game, or `undefined` if there isn't exactly one. */
export function findWinningSide({
  sides,
  winners,
}: BestOfGame): ReadonlyArray<SbUserId> | undefined {
  const winningSides = sides.filter(side => side.some(id => winners.includes(id)))
  return winningSides.length === 1 ? winningSides[0] : undefined
}

/**
 * Returns the score of a series after `games`, which must all have been played by the same sides.
 * The sides are in the order they have in the first game.
 */
export function getBestOfScore(games: ReadonlyArray<BestOfGame>): BestOfScore[] {
  const wins = new Map<string, number>()
  for (const game of games) {
    const winner = findWinningSide(game)
    if (winner) {
      const key = getSideKey(winner)
      wins.set(key, (wins.get(key) ?? 0) + 1)
    }
  }
  return (games[0]?.sides ?? []).map(players => ({
    players,
    wins: wins.get(getSideKey(players)) ?? 0,
  }))
}

/** Returns the side that has won a series, or `undefined` if it isn't decided yet. */
export function findBestOfWinner(
  score: ReadonlyArray<BestOfScore>,
  bestOf: number,
): BestOfScore | undefined {
  return score.find(side => side.wins >= getWinsNeeded(bestOf))
}
