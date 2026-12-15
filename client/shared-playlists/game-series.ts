import { ReadonlyDeep } from 'type-fest'
import {
  BestOf,
  BestOfGame,
  findWinningSide,
  GameSeriesJson,
  getBestOfScore,
  getMatchupKey,
  getWinsNeeded,
  SeriesFormat,
  toGameSides,
  toSeriesFormat,
} from '../../common/games/best-of'
import { GameSource } from '../../common/games/configuration'
import { GameRecordJson } from '../../common/games/games'
import { SbUserId } from '../../common/users/sb-user-id'

type Game = ReadonlyDeep<GameRecordJson>

export interface GameSeries extends SeriesFormat {
  /** The id of the series' first game, which is unique among the series of a playlist. */
  id: string
  /** The players on each side. */
  sides: ReadonlyArray<ReadonlyArray<SbUserId>>
  /** The sides' names, `null` for one without, if the lobby that played the series named them. */
  sideNames?: ReadonlyArray<string | null>
  /** What the lobby that played the series called it. */
  title?: string
  /** The games that were played, in the order they were played. */
  games: ReadonlyArray<Game>
  /** Whether `bestOf` was chosen by someone, rather than worked out from the games. */
  isLengthChosen: boolean
}

/**
 * Returns how many games to show a series as having while its results are hidden, which doesn't give
 * away how soon it was decided. Games that nobody won can make a series go on for longer than its
 * length.
 */
export function getShownLength(bestOf: number, playedCount: number): number {
  return Math.max(bestOf, playedCount)
}

const LONGEST_SERIES = 9

/** Games of one series aren't expected to start further apart than this. */
const MAX_TIME_BETWEEN_GAMES_MS = 12 * 60 * 60 * 1000

/** Games that make up one or more series with the same sides. */
interface SeriesRun {
  key: string
  sides: BestOfGame['sides']
  games: Game[]
  /** The series the games are known to have been played in, if they are. */
  saved?: GameSeriesJson
}

/**
 * Groups the games of a playlist into best-of series. The games of a series are put in the order
 * they were played, whichever way the playlist is sorted.
 *
 * `savedSeries` has the series that the games are known to have been played in, which keep the
 * length they were played with. Of the other games, the ones next to each other in the playlist
 * with the same players belong to the same series. The lengths of those series are the shortest
 * ones that fit how their games went.
 *
 * `lengths` has the lengths that were chosen for series, by the id of the series' first game, which
 * take the place of any other length. Unless it's in a saved series, such a game always starts a
 * series, which goes on until a side has won it.
 */
export function groupIntoSeries(
  games: ReadonlyArray<Game>,
  lengths: ReadonlyMap<string, BestOf>,
  savedSeries: ReadonlyArray<GameSeriesJson>,
): GameSeries[] {
  const savedByGameId = new Map(savedSeries.flatMap(s => s.gameIds.map(id => [id, s] as const)))
  const runsBySavedId = new Map<string, SeriesRun>()

  const runs: SeriesRun[] = []
  /** The run that the previous game is in, unless that game is in a saved series. */
  let lastRun: SeriesRun | undefined
  for (const game of games) {
    const { sides } = toBestOfGame(game)
    const saved = savedByGameId.get(game.id)
    if (saved) {
      lastRun = undefined
      const savedRun = runsBySavedId.get(saved.id)
      if (savedRun) {
        savedRun.games.push(game)
      } else {
        const run = { key: saved.id, sides: saved.sides ?? sides, games: [game], saved }
        runsBySavedId.set(saved.id, run)
        runs.push(run)
      }
      continue
    }

    const key = getMatchupKey(sides)
    if (lastRun?.key === key) {
      lastRun.games.push(game)
    } else {
      lastRun = { key, sides, games: [game] }
      runs.push(lastRun)
    }
  }

  const result: GameSeries[] = []
  for (const run of runs) {
    let remaining = run.games.toSorted((a, b) => a.startTime - b.startTime)
    if (run.saved) {
      const { id } = remaining[0]
      const chosenLength = lengths.get(id)
      const { title, sideNames } = run.saved
      result.push({
        id,
        sides: run.sides,
        ...(sideNames ? { sideNames } : {}),
        ...(title !== undefined ? { title } : {}),
        games: remaining,
        ...(chosenLength !== undefined ? { bestOf: chosenLength } : toSeriesFormat(run.saved)),
        isLengthChosen: chosenLength !== undefined,
      })
      continue
    }

    while (remaining.length) {
      const id = remaining[0].id
      const chosenLength = lengths.get(id)
      const count = countSeriesGames(remaining, lengths, chosenLength)
      const seriesGames = remaining.slice(0, count)
      result.push({
        id,
        sides: run.sides,
        games: seriesGames,
        bestOf: chosenLength ?? findShortestLength(seriesGames),
        isLengthChosen: chosenLength !== undefined,
      })
      remaining = remaining.slice(count)
    }
  }
  return result
}

/**
 * Returns the best-of series that some of a playlist's games seem to have been played in, for a
 * playlist that can have other games as well. Games with the same players can be in the same series
 * even if the playlist has other games between them. Matchmaking games are only in saved series, since
 * meeting the same opponent again there is a coincidence.
 *
 * `savedSeries` and `lengths` are the same as for `groupIntoSeries`.
 */
export function findSeries(
  games: ReadonlyArray<Game>,
  lengths: ReadonlyMap<string, BestOf>,
  savedSeries: ReadonlyArray<GameSeriesJson>,
): GameSeries[] {
  const savedGameIds = new Set(savedSeries.flatMap(s => s.gameIds))
  const gamesByMatchup = new Map<string, Game[]>()
  for (const game of games) {
    if (game.config.gameSource === GameSource.Matchmaking && !savedGameIds.has(game.id)) {
      continue
    }
    const key = getMatchupKey(toBestOfGame(game).sides)
    const sameMatchup = gamesByMatchup.get(key)
    if (sameMatchup) {
      sameMatchup.push(game)
    } else {
      gamesByMatchup.set(key, [game])
    }
  }
  return groupIntoSeries(Array.from(gamesByMatchup.values()).flat(), lengths, savedSeries).filter(
    s => s.bestOf > 1 && s.sides.length > 1,
  )
}

/** Returns how many of `games`, which have the same players, are in the series the first starts. */
function countSeriesGames(
  games: ReadonlyArray<Game>,
  lengths: ReadonlyMap<string, BestOf>,
  chosenLength: BestOf | undefined,
): number {
  const maxGames = chosenLength ?? LONGEST_SERIES
  const winsNeeded = getWinsNeeded(maxGames)

  for (let i = 0; i < games.length; i++) {
    if (i > 0) {
      const isFarApart = games[i].startTime - games[i - 1].startTime > MAX_TIME_BETWEEN_GAMES_MS
      if (lengths.has(games[i].id) || (chosenLength === undefined && isFarApart)) {
        return i
      }
    }
    const score = getBestOfScore(games.slice(0, i + 1).map(toBestOfGame))
    if (i + 1 >= maxGames || score.some(side => side.wins >= winsNeeded)) {
      return i + 1
    }
  }
  return games.length
}

/** Returns the length of the shortest best-of series that could have gone the way `games` did. */
function findShortestLength(games: ReadonlyArray<Game>): number {
  const score = getBestOfScore(games.map(toBestOfGame))
  const mostWins = Math.max(0, ...score.map(side => side.wins))
  const leaders = score.filter(side => side.wins === mostWins)
  // If the last game put its winner ahead it can have decided the series. Otherwise someone still
  // needed another win, and the games that followed aren't in the playlist.
  const lastWinner = findWinningSide(toBestOfGame(games.at(-1)!))
  const isDecided =
    leaders.length === 1 &&
    lastWinner !== undefined &&
    leaders[0].players.some(id => lastWinner.includes(id))
  const winsNeeded = isDecided ? mostWins : mostWins + 1
  // Draws can make a series go on for longer than its wins account for.
  const gamesNeeded = games.length % 2 === 1 ? games.length : games.length + 1
  return Math.min(Math.max(winsNeeded * 2 - 1, gamesNeeded), LONGEST_SERIES)
}

function toBestOfGame(game: Game): BestOfGame {
  return {
    sides: toGameSides(
      game.config.teams.map(team => team.filter(p => !p.isComputer).map(p => p.id)),
    ),
    winners: (game.results ?? []).filter(([, { result }]) => result === 'win').map(([id]) => id),
  }
}
