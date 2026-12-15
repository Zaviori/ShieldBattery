import { describe, expect, test } from 'vitest'
import { BestOf, GameSeriesJson } from '../../common/games/best-of'
import { GameSource } from '../../common/games/configuration'
import { GameRecordJson } from '../../common/games/games'
import { findSeries, groupIntoSeries } from './game-series'

const HOUR_MS = 60 * 60 * 1000

/**
 * Makes a game between the given teams, won by the players in `winners`. It's played `id` minutes
 * after the epoch, unless `startTime` is given.
 */
function makeGame(
  id: number,
  teams: number[][],
  winners: number[] = [],
  startTime = id * 60 * 1000,
): GameRecordJson {
  return {
    id: `game-${id}`,
    startTime,
    config: {
      gameSource: GameSource.Lobby,
      teams: teams.map(team => team.map(p => ({ id: p, isComputer: false }))),
    },
    results: teams.flat().map(p => [p, { result: winners.includes(p) ? 'win' : 'loss' }]),
  } as unknown as GameRecordJson
}

/** Makes consecutive games between players 1 and 2 with the given winners (0 for no winner). */
function makeGames(...winners: number[]): GameRecordJson[] {
  return winners.map((winner, i) => makeGame(i + 1, [[1], [2]], [winner]))
}

/** Returns the length and the numbers of the games of each series. */
function summarize(
  games: GameRecordJson[],
  lengths: Array<[gameId: string, bestOf: BestOf]> = [],
  savedSeries: GameSeriesJson[] = [],
): Array<[bestOf: number, games: string]> {
  return groupIntoSeries(games, new Map(lengths), savedSeries).map(s => [
    s.bestOf,
    s.games.map(g => g.id.replace('game-', '')).join(' '),
  ])
}

describe('client/shared-playlists/game-series', () => {
  test('finds series of matchmaking games only if they were saved as one', () => {
    const games = makeGames(1, 2, 1).map(g => ({
      ...g,
      config: { ...g.config, gameSource: GameSource.Matchmaking },
    })) as GameRecordJson[]
    const saved: GameSeriesJson = { id: 'saved', bestOf: 3, gameIds: ['game-1', 'game-2'] }

    expect(findSeries(games, new Map(), [])).toEqual([])
    expect(findSeries(games, new Map(), [saved]).map(s => s.games.map(g => g.id))).toEqual([
      ['game-1', 'game-2'],
    ])
  })

  test('groups consecutive games between the same players', () => {
    const games = [
      makeGame(1, [[1], [2]], [1]),
      makeGame(2, [[2], [1]], [2]),
      makeGame(3, [[1], [2]], [1]),
      makeGame(4, [[3], [4]], [3]),
      makeGame(5, [[3], [4]], [3]),
    ]

    expect(summarize(games)).toEqual([
      [3, '1 2 3'],
      [3, '4 5'],
    ])
  })

  describe('with saved series', () => {
    const saved: GameSeriesJson = { id: 'saved', bestOf: 5, gameIds: ['game-2', 'game-4'] }

    test('keeps their games together with the length they were played with', () => {
      // Going by the games alone, these would all be in one series.
      expect(summarize(makeGames(1, 1, 2, 1, 2), [], [saved])).toEqual([
        [1, '1'],
        [5, '2 4'],
        [1, '3'],
        [1, '5'],
      ])
    })

    test('does not split them when a side has won or a length was chosen for a later game', () => {
      const bestOf1: GameSeriesJson = { ...saved, bestOf: 1 }
      expect(summarize(makeGames(1, 1, 2, 1), [['game-4', 3]], [bestOf1])[1]).toEqual([1, '2 4'])
    })

    test('a length chosen for them takes precedence', () => {
      const games = makeGames(2, 1, 2, 1)
      expect(summarize(games, [['game-2', 7]], [saved])[1]).toEqual([7, '2 4'])
      expect(groupIntoSeries(games, new Map([['game-2', 7]]), [saved])[1].isLengthChosen).toBe(true)
      expect(groupIntoSeries(games, new Map(), [saved])[1].isLengthChosen).toBe(false)
    })

    test('orders their games by when they were played', () => {
      expect(summarize(makeGames(1, 1, 2, 1).reverse(), [], [saved])).toContainEqual([5, '2 4'])
    })

    test('keep how they were played, what they were called and the sides they were played by', () => {
      const named: GameSeriesJson = {
        id: 'named',
        bestOf: 2,
        playAll: true,
        gameIds: ['game-1', 'game-2'],
        title: 'Group A',
        sides: [
          [1, 3],
          [2, 4],
        ] as GameSeriesJson['sides'],
        sideNames: ['Sunrise', null],
      }
      const [series] = groupIntoSeries(makeGames(1, 2), new Map(), [named])
      expect(series).toMatchObject({
        bestOf: 2,
        playAll: true,
        title: 'Group A',
        sides: named.sides,
        sideNames: ['Sunrise', null],
        isLengthChosen: false,
      })
      expect(series).not.toHaveProperty('noSetLength')

      const chosen = groupIntoSeries(makeGames(1, 2), new Map([['game-1', 3]]), [named])[0]
      expect(chosen).toMatchObject({ bestOf: 3, title: 'Group A', isLengthChosen: true })
      expect(chosen).not.toHaveProperty('playAll')
    })

    test('with no set length are as long as the games played in them', () => {
      const open: GameSeriesJson = {
        id: 'open',
        bestOf: 3,
        noSetLength: true,
        gameIds: ['game-1', 'game-2', 'game-3'],
      }
      expect(groupIntoSeries(makeGames(2, 2, 1), new Map(), [open])[0]).toMatchObject({
        bestOf: 3,
        noSetLength: true,
      })
    })
  })

  test('orders games within a series by when they were played', () => {
    expect(summarize(makeGames(1, 2, 1).reverse())).toEqual([[3, '1 2 3']])
  })

  test('keeps the same players meeting again later apart', () => {
    const games = [
      makeGame(1, [[1], [2]], [1]),
      makeGame(2, [[3], [4]], [3]),
      makeGame(3, [[1], [2]], [1]),
    ]

    expect(summarize(games)).toEqual([
      [1, '1'],
      [1, '2'],
      [1, '3'],
    ])
  })

  test.each([
    ['a single game', [1], 1],
    ['2-0', [1, 1], 3],
    ['2-1', [1, 2, 1], 3],
    ['3-0', [1, 1, 1], 5],
    ['3-2', [1, 2, 2, 1, 1], 5],
    ['4-1', [1, 2, 1, 1, 1], 7],
    ['4-3', [1, 2, 1, 2, 1, 2, 1], 7],
    ['5-4', [1, 2, 1, 2, 1, 2, 1, 2, 1], 9],
  ])('works out the length of a series that ended %s', (_, winners, bestOf) => {
    const games = makeGames(...winners)

    expect(summarize(games)).toEqual([[bestOf, games.map((_, i) => i + 1).join(' ')]])
  })

  test.each([
    ['1-1', [1, 2], 3],
    ['2-1, with the last game won by the side behind', [1, 1, 2], 5],
    ['2-2', [1, 2, 1, 2], 5],
  ])('leaves room for the games missing from a series at %s', (_, winners, bestOf) => {
    expect(summarize(makeGames(...winners)).map(([b]) => b)).toEqual([bestOf])
  })

  test('has room for games without a winner', () => {
    expect(summarize(makeGames(1, 0, 0, 1))).toEqual([[5, '1 2 3 4']])
    expect(summarize(makeGames(0, 0))).toEqual([[3, '1 2']])
  })

  test('starts a new series after the longest one possible', () => {
    expect(summarize(makeGames(1, 1, 1, 1, 1, 2, 2))).toEqual([
      [9, '1 2 3 4 5'],
      [3, '6 7'],
    ])
  })

  test('starts a new series if the next game was played much later', () => {
    const games = [
      makeGame(1, [[1], [2]], [1], 0),
      makeGame(2, [[1], [2]], [1], HOUR_MS),
      makeGame(3, [[1], [2]], [2], 25 * HOUR_MS),
      makeGame(4, [[1], [2]], [2], 26 * HOUR_MS),
    ]

    expect(summarize(games)).toEqual([
      [3, '1 2'],
      [3, '3 4'],
    ])
    expect(summarize(games, [['game-1', 5]])).toEqual([[5, '1 2 3 4']])
  })

  test('uses the chosen lengths', () => {
    const games = makeGames(1, 1, 1, 1, 2, 1, 2, 2)

    expect(
      summarize(games, [
        ['game-1', 3],
        ['game-5', 7],
      ]),
    ).toEqual([
      [3, '1 2'],
      [3, '3 4'],
      [7, '5 6 7 8'],
    ])
    expect(groupIntoSeries(games, new Map([['game-1', 3]]), []).map(s => s.isLengthChosen)).toEqual(
      [true, false],
    )
  })

  describe('findSeries', () => {
    /** Returns the numbers of the games of each series that's found. */
    const find = (games: GameRecordJson[], savedSeries: GameSeriesJson[] = []) =>
      findSeries(games, new Map(), savedSeries).map(s =>
        s.games.map(g => g.id.replace('game-', '')).join(' '),
      )

    test('finds series that have other games between theirs', () => {
      const games = [
        makeGame(4, [[2], [1]], [1]),
        makeGame(1, [[1], [3]], [1]),
        makeGame(2, [[1], [2]], [1]),
      ]
      expect(find(games)).toEqual(['2 4'])
    })

    test('leaves out games that were not part of a series', () => {
      const games = [
        makeGame(1, [[1], [2]], [1]),
        makeGame(2, [[1], [2]], [1], 24 * HOUR_MS),
        makeGame(3, [[1]]),
        makeGame(4, [[1]]),
      ]
      expect(find(games)).toEqual([])
    })

    test('leaves out matchmaking games, also between the games of a series', () => {
      const [first, ladder, second] = makeGames(1, 2, 1)
      const games = [
        first,
        {
          ...ladder,
          config: { ...ladder.config, gameSource: GameSource.Matchmaking },
        } as GameRecordJson,
        second,
      ]

      expect(find(games)).toEqual(['1 3'])
      expect(find(games.slice(0, 2))).toEqual([])
    })

    test('finds a saved series that only has one game so far', () => {
      const saved: GameSeriesJson = { id: 'saved', bestOf: 3, gameIds: ['game-1'] }
      expect(find(makeGames(1), [saved])).toEqual(['1'])
    })
  })

  test('treats teams as sides, and players without teams as their own side', () => {
    const teamGame = makeGame(1, [
      [1, 2],
      [3, 4],
    ])
    const otherTeams = makeGame(2, [
      [1, 3],
      [2, 4],
    ])
    const melee = makeGame(3, [[1, 2]])

    const series = groupIntoSeries([teamGame, otherTeams, melee], new Map(), [])

    expect(series.map(s => s.sides)).toEqual([
      [
        [1, 2],
        [3, 4],
      ],
      [
        [1, 3],
        [2, 4],
      ],
      [[1], [2]],
    ])
  })
})
